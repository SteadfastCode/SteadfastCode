// Sign in the box (server/box-login.js): what the page may send, what it takes from the box's
// answer, and what the card says about when the sign-in ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loginRequest, parseLoginReply, loginCard, isClaudeSignInLink } from '../server/box-login.js';

test('the page sends three typed steps and nothing else', () => {
  assert.deepEqual(loginRequest({ step: 'start', kind: 'cli' }), { body: { action: 'login-start', kind: 'cli' } });
  assert.deepEqual(loginRequest({ step: 'start', kind: 'token' }), { body: { action: 'login-start', kind: 'token' } });
  assert.deepEqual(loginRequest({ step: 'finish', id: 'abcdef123456', code: '  abc_DEF-123#state-xyz \n' }), { body: { action: 'login-finish', id: 'abcdef123456', code: 'abc_DEF-123#state-xyz' } });
  assert.deepEqual(loginRequest({ step: 'cancel', id: 'abcdef123456' }), { body: { action: 'login-cancel', id: 'abcdef123456' } });
  for (const bad of [
    { step: 'start', kind: 'root' },
    { step: 'finish', id: 'abcdef123456', code: 'two words' },
    { step: 'finish', id: 'abcdef123456', code: 'x"; rm' },
    { step: 'finish', id: '../etc/passwd', code: 'abc_DEF-123#state' },
    { step: 'cancel', id: '' },
    { step: 'restart' },
  ]) {
    assert.ok(loginRequest(bad).error, `should refuse ${JSON.stringify(bad)}`);
  }
});

test('the box\'s answer: its words, its facts, and only a link to Claude\'s own sign-in page', () => {
  const started = parseLoginReply('Open the sign-in link, sign in, and paste the code it shows back here.\nlogin: {"command":"login.start","ok":true,"id":"abcdef123456","kind":"cli","state":null,"url":"https://claude.ai/oauth/authorize?z-abc","expires_at":null,"pending":false}');
  assert.equal(started.ok, true);
  assert.equal(started.id, 'abcdef123456');
  assert.equal(started.url, 'https://claude.ai/oauth/authorize?z-abc');
  assert.doesNotMatch(started.words, /login:/);
  const sneaky = parseLoginReply('x\nlogin: {"ok":true,"id":"abcdef123456","url":"https://claude.ai.evil.example/oauth/authorize?x"}');
  assert.equal(sneaky.url, null);
  assert.equal(isClaudeSignInLink('javascript:alert(1)'), false);
  assert.equal(isClaudeSignInLink('https://claude.ai/settings'), false);
  // A refusal before the box got as far as the facts line (an old box, a bad argument).
  const refused = parseLoginReply('I could not handle that: unknown command "login.start"');
  assert.equal(refused.ok, false);
  assert.match(refused.words, /unknown command/);
});

test('the card: green while far off, amber inside five days, red inside one and once it has run out', () => {
  const now = Date.parse('2027-01-20T12:00:00Z');
  const at = (days) => ({ cli: { ok: true, expiresAt: new Date(now + days * 86_400_000).toISOString(), account: 'daniel@example.com' }, token: null, pending: null, last: null });
  assert.equal(loginCard(at(20), now).tone, 'ok');
  assert.match(loginCard(at(20), now).cliLine, /in 20 days\. Signed in as daniel@example\.com\.$/);
  assert.equal(loginCard(at(4), now).tone, 'warn');
  assert.equal(loginCard(at(0.5), now).tone, 'bad');
  assert.match(loginCard(at(0.5), now).cliLine, /in 12 hours/);
  assert.match(loginCard(at(-1), now).cliLine, /ran out/);
  assert.match(loginCard(at(20), now).tokenLine, /No yearly token/);
  const unknown = loginCard({ cli: { ok: false, reason: 'no credentials file' } }, now);
  assert.equal(unknown.tone, 'warn');
  assert.match(unknown.cliLine, /no credentials file/);
  assert.equal(loginCard(null, now), null, 'a box from before this change sends no card');
  const last = loginCard({ ...at(20), last: { kind: 'cli', ok: false, state: 'failed', message: 'a different Claude account', at: new Date(now - 60_000).toISOString() } }, now);
  assert.match(last.lastLine, /didn’t go through: a different Claude account/);
});

test('the sign-in route sits under /api/admin, so only an admin reaches it', () => {
  assert.ok(fs.existsSync(new URL('../functions/api/admin/routine/login.js', import.meta.url)));
  const middleware = fs.readFileSync(new URL('../functions/api/admin/_middleware.js', import.meta.url), 'utf8');
  assert.match(middleware, /isAdmin\(env, email\)/);
});
