// The people on a client's side (server/people.js): what a person must be, the pass a lab page
// sends feedback with, and the feedback endpoint itself: only with a good pass, into the project's
// messages as feedback from that person, with the page it came from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPerson, signLabPass, readLabPass, cleanOrigin, LAB_PASS_DAYS } from '../server/people.js';
import { onRequestGet, onRequestPost, onRequestOptions } from '../functions/api/lab/feedback.js';

const LINK_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const LINK_ID = '11111111-2222-3333-4444-555555555555';

test('a person is a name, perhaps an email, and a role only when Daniel is choosing', () => {
  assert.equal(checkPerson({ name: '   ' }).error, 'Type a name.');
  assert.equal(checkPerson({ name: 'x'.repeat(61) }).error, 'Keep the name under 60 characters.');
  assert.deepEqual(checkPerson({ name: '  Chazz   Lowen ', email: ' Chazz@Example.com ' }).person, { name: 'Chazz Lowen', email: 'chazz@example.com' });
  assert.equal(checkPerson({ name: 'Dan', email: 'not an email' }).error, 'That email address doesn’t look right.');
  assert.deepEqual(checkPerson({ name: 'Dan', email: '' }).person, { name: 'Dan', email: null }, 'an emptied email is cleared');
  assert.deepEqual(checkPerson({ name: 'Dan', role: 'admin' }).person, { name: 'Dan' }, 'a client can’t hand out roles');
  assert.deepEqual(checkPerson({ name: 'Dan', role: 'admin' }, { mayChooseRole: true }).person, { name: 'Dan', role: 'admin' });
  assert.equal(checkPerson({ name: 'Dan', role: 'owner' }, { mayChooseRole: true }).error, 'A role is member or admin.');
  assert.deepEqual(checkPerson({ role: 'member' }, { partial: true, mayChooseRole: true }).person, { role: 'member' }, 'a change checks only what was sent');
});

test('a lab pass names its link, runs out, and can’t be forged or moved to another link', async () => {
  const env = { LINK_KEY };
  const now = Date.parse('2026-12-03T12:00:00Z');
  const pass = await signLabPass(env, LINK_ID, now);
  assert.equal(await readLabPass(env, pass, now), LINK_ID);
  assert.equal(await readLabPass(env, pass, now + (LAB_PASS_DAYS + 1) * 86400_000), null, 'run out');
  assert.equal(await readLabPass(env, pass.replace(LINK_ID, LINK_ID.replace('1111', '9999')), now), null, 'another link');
  assert.equal(await readLabPass(env, pass.slice(0, -2) + '00', now), null, 'a changed signature');
  assert.equal(await readLabPass({ LINK_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(1))) }, pass, now), null, 'another key');
  assert.equal(await readLabPass(env, 'nonsense', now), null);
  assert.equal(await signLabPass({}, LINK_ID, now), null, 'no key, no pass');
});

test('where feedback came from is one short plain line', () => {
  assert.equal(cleanOrigin('  Halo\n picker <b> '), 'Halo picker b');
  assert.equal(cleanOrigin('x'.repeat(200)).length, 80);
  assert.equal(cleanOrigin(''), null);
  assert.equal(cleanOrigin(7), null);
});

/** A database with one link, its project and its person, that records what is written to it. */
function db({ link = {}, person = { id: 'pe1', project_id: 'p1', name: 'Chazz', email: null, role: 'member' } } = {}) {
  const writes = [];
  const theLink = { id: LINK_ID, project_id: 'p1', person_id: 'pe1', revoked_at: null, expires_at: '2999-01-01T00:00:00.000Z', ...link };
  return {
    writes,
    prepare: (sql) => ({
      bind: (...args) => ({
        first: async () => {
          if (/FROM client_links/.test(sql)) return args[0] === LINK_ID ? theLink : null;
          if (/FROM projects/.test(sql)) return { id: 'p1', status: 'preview', answers: JSON.stringify({ contactName: 'Andrew Lowen' }) };
          if (/FROM people/.test(sql)) return person;
          return null;
        },
        run: async () => { writes.push({ sql, args }); return { meta: { last_row_id: 1 } }; },
      }),
    }),
  };
}
const post = (env, body) => onRequestPost({ request: new Request('https://steadfastcode.tech/api/lab/feedback', { method: 'POST', headers: { origin: 'https://lab.example.pages.dev', 'content-type': 'application/json' }, body: JSON.stringify(body) }), env });

test('feedback with a good pass becomes a message from that person, marked as feedback with its page', async () => {
  const env = { LINK_KEY, INTAKE: db() };
  const pass = await signLabPass(env, LINK_ID);
  const who = await onRequestGet({ request: new Request(`https://steadfastcode.tech/api/lab/feedback?pass=${pass}`), env });
  assert.deepEqual(await who.json(), { name: 'Chazz' });
  const sent = await post(env, { pass, body: '  The ring turns too fast.  ', origin: 'Halo picker' });
  assert.equal(sent.status, 201);
  assert.equal(sent.headers.get('access-control-allow-origin'), '*', 'the lab is on another address');
  assert.equal(env.INTAKE.writes.length, 1);
  assert.match(env.INTAKE.writes[0].sql, /INSERT INTO messages/);
  const [projectId, , sender, name, text, personId, kind, origin] = env.INTAKE.writes[0].args;
  assert.deepEqual([projectId, sender, name, text, personId, kind, origin], ['p1', 'client', 'Chazz', 'The ring turns too fast.', 'pe1', 'feedback', 'Halo picker']);
});

test('feedback from the shared link is signed with the project’s contact', async () => {
  const env = { LINK_KEY, INTAKE: db({ link: { person_id: null }, person: null }) };
  await post(env, { pass: await signLabPass(env, LINK_ID), body: 'Love the clouds.', origin: 'Edges' });
  assert.equal(env.INTAKE.writes[0].args[3], 'Andrew Lowen');
  assert.equal(env.INTAKE.writes[0].args[5], null);
});

test('no pass, a forged pass, a turned-off link or a removed person sends nothing, and learns nothing', async () => {
  const good = { LINK_KEY, INTAKE: db() };
  const pass = await signLabPass(good, LINK_ID);
  for (const [why, env, body] of [
    ['no pass', good, { body: 'hi' }],
    ['forged', good, { pass: pass.slice(0, -4) + 'abcd', body: 'hi' }],
    ['link turned off', { LINK_KEY, INTAKE: db({ link: { revoked_at: '2026-12-01T00:00:00.000Z' } }) }, { pass, body: 'hi' }],
    ['link expired', { LINK_KEY, INTAKE: db({ link: { expires_at: '2020-01-01T00:00:00.000Z' } }) }, { pass, body: 'hi' }],
    ['person removed', { LINK_KEY, INTAKE: db({ person: null }) }, { pass, body: 'hi' }],
  ]) {
    const answer = await post(env, body);
    assert.equal(answer.status, 401, why);
    assert.deepEqual(Object.keys(await answer.json()), ['error'], why);
    assert.equal(env.INTAKE.writes.length, 0, why);
  }
  assert.equal((await post(good, { pass, body: '   ' })).status, 400, 'empty feedback');
  assert.equal(good.INTAKE.writes.length, 0);
  assert.equal(onRequestOptions().status, 204);
});
