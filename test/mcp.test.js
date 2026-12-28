// The MCP endpoint (2026-12-26, SCS-010). Three things the item named — the auth gate, the tool
// list and the duplicate check — and the tools themselves, run end to end: a JSON-RPC body goes
// into functions/api/mcp.js and what comes back out, and what landed in the stand-in database, is
// what the tests read. The protocol rules in server/mcp.js are pure and tested as such.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantsFrom, toolsFor, sameSecret, MIN_TOKEN, LATEST_PROTOCOL, READ, WRITE } from '../server/mcp.js';
import { leadTools, duplicatesOf, sameSite, samePhone, whenHappened, statusesAsked } from '../server/mcp-leads.js';
import { STATUSES } from '../server/leads.js';
import * as mcp from '../functions/api/mcp.js';

const READ_TOKEN = 'read-only-0123456789abcdefghij';
const WRITE_TOKEN = 'read-write-0123456789abcdefghij';

/**
 * A stand-in for the INTAKE binding, the same idea as test/leads.test.js: three tables in memory
 * and only the statements these routes send. An unknown statement throws, so a new query shape is
 * a failing test rather than a quiet pass.
 */
function fakeIntake(seed = {}) {
  const tables = { leads: [...(seed.leads ?? [])], lead_touches: [...(seed.lead_touches ?? [])], projects: [...(seed.projects ?? [])] };
  let touchId = tables.lead_touches.reduce((m, t) => Math.max(m, t.id ?? 0), 0);
  const lit = (v) => (v === 'NULL' ? null : v.replace(/^'|'$/g, ''));
  function exec(sql, params) {
    const s = sql.replace(/\s+/g, ' ').trim();
    let m;
    if ((m = s.match(/^INSERT INTO (\w+) \(([^)]+)\) VALUES \((.+)\)$/))) {
      const cols = m[2].split(',').map((c) => c.trim());
      const vals = m[3].split(',').map((x) => x.trim());
      let pi = 0;
      const row = {};
      cols.forEach((c, i) => { row[c] = vals[i] === '?' ? params[pi++] : lit(vals[i]); });
      if (m[1] === 'lead_touches') row.id = ++touchId;
      tables[m[1]].push(row);
      return { results: [], meta: { changes: 1 } };
    }
    if ((m = s.match(/^UPDATE (\w+) SET (.+) WHERE id = \?$/))) {
      const row = tables[m[1]].find((r) => r.id === params[params.length - 1]);
      let pi = 0;
      for (const st of m[2].split(',').map((x) => x.trim())) {
        const [col, val] = st.split(' = ').map((x) => x.trim());
        const v = val === '?' ? params[pi++] : lit(val);
        if (row) row[col] = v;
      }
      return { results: [], meta: { changes: row ? 1 : 0 } };
    }
    if (/^SELECT \* FROM leads WHERE id = \?$/.test(s)) return { results: tables.leads.filter((r) => r.id === params[0]) };
    if (/^SELECT \* FROM leads ORDER BY/.test(s)) return { results: [...tables.leads] };
    if (/FROM lead_touches t JOIN \(SELECT lead_id, MAX\(id\) AS id FROM lead_touches GROUP BY lead_id\)/.test(s)) {
      const last = new Map();
      for (const t of tables.lead_touches) if (!last.has(t.lead_id) || last.get(t.lead_id).id < t.id) last.set(t.lead_id, t);
      return { results: [...last.values()] };
    }
    if (/FROM lead_touches WHERE lead_id = \?/.test(s)) {
      const rows = tables.lead_touches.filter((t) => t.lead_id === params[0]).sort((a, b) => b.id - a.id);
      return { results: rows };
    }
    if (/FROM projects WHERE lead_id = \?/.test(s)) return { results: tables.projects.filter((p) => p.lead_id === params[0]) };
    if (/FROM projects WHERE lead_id IS NOT NULL/.test(s)) return { results: tables.projects.filter((p) => p.lead_id) };
    throw new Error(`the fake D1 does not know: ${s}`);
  }
  const bound = (sql, params) => ({ all: async () => exec(sql, params), first: async () => exec(sql, params).results[0] ?? null, run: async () => exec(sql, params) });
  return { prepare: (sql) => ({ ...bound(sql, []), bind: (...params) => bound(sql, params) }), batch: async (stmts) => { const out = []; for (const st of stmts) out.push(await st.run()); return out; }, tables };
}

const lead = (over = {}) => ({
  id: 'lead-1', received_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z', kind: 'prospect',
  name: 'Pat Miller', email: 'pat@example.com', phone: '(717) 555-0100', business: 'Miller Plumbing', plan: null,
  site: 'https://www.millerplumbing.test/home', message: '', source_detail: null, status: 'new', role: 'owner',
  category: 'plumber', town: 'Lititz', site_state: 'outdated', why: null, next_step: null, next_at: null, mock_url: null,
  ...over,
});

const envWith = (intake, over = {}) => ({ INTAKE: intake, MCP_READ_TOKEN: READ_TOKEN, MCP_WRITE_TOKEN: WRITE_TOKEN, MCP_LOG_LEVEL: 'off', ...over });

async function rpc(env, message, token = WRITE_TOKEN) {
  const headers = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const res = await mcp.onRequestPost({ request: new Request('https://steadfastcode.tech/api/mcp', { method: 'POST', headers, body: JSON.stringify(message) }), env });
  return { status: res.status, headers: res.headers, body: res.status === 202 ? null : await res.json() };
}

const call = (env, name, args, token) => rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);
/** What a tool answered, as the object it serialized. */
const answer = (body) => JSON.parse(body.result.content[0].text);

// ---------------------------------------------------------------- the gate

test('with no token configured the endpoint serves nothing at all', async () => {
  const env = { INTAKE: fakeIntake(), MCP_LOG_LEVEL: 'off' };
  const res = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, null);
  assert.equal(res.status, 503);
  assert.match(res.body.error.message, /not configured/);
  // And not even with a guessed bearer, since there is nothing to guess.
  assert.equal((await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'anything')).status, 503);
});

test('a token too short to be real is ignored, which leaves the endpoint closed', () => {
  const short = 'x'.repeat(MIN_TOKEN - 1);
  const lines = [];
  const gate = grantsFrom({ MCP_READ_TOKEN: short }, `Bearer ${short}`, (level, message) => lines.push(`${level}: ${message}`));
  assert.equal(gate.state, 'unconfigured');
  assert.match(lines.join('\n'), /MCP_READ_TOKEN ignored.*source: the deployment's variables/);
});

test('the read token is ignored when it is the same string as the write token', () => {
  const both = 'the-same-token-0123456789abcdef';
  const lines = [];
  const gate = grantsFrom({ MCP_READ_TOKEN: both, MCP_WRITE_TOKEN: both }, `Bearer ${both}`, (level, message) => lines.push(message));
  assert.deepEqual(gate.grants, [READ, WRITE], 'it is the write token, and only the write token');
  assert.match(lines.join('\n'), /same string as MCP_WRITE_TOKEN/);
});

test('a missing or wrong bearer is refused with 401 and asked for one', async () => {
  const env = envWith(fakeIntake());
  const none = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, null);
  assert.equal(none.status, 401);
  assert.match(none.headers.get('www-authenticate'), /Bearer/);
  assert.equal((await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, `${READ_TOKEN}x`)).status, 401);
  assert.equal((await rpc(env, { jsonrpc: '2.0', id: 1, method: 'initialize' }, 'nope')).status, 401, 'even initialize');
});

test('the token is compared without an early exit on the first wrong byte', () => {
  assert.equal(sameSecret('Bearer abc', 'Bearer abc'), true);
  assert.equal(sameSecret('Bearer abc', 'Bearer abd'), false);
  assert.equal(sameSecret('Bearer abc', 'Bearer abcd'), false);
  assert.equal(sameSecret(null, ''), true);
});

test('the database being unbound is a 503, not a 500 half way through a tool', async () => {
  const res = await rpc({ MCP_READ_TOKEN: READ_TOKEN, MCP_LOG_LEVEL: 'off' }, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, READ_TOKEN);
  assert.equal(res.status, 503);
  assert.match(res.body.error.message, /INTAKE database/);
});

test('there is no event stream and no session to end', async () => {
  const get = await mcp.onRequestGet({ request: new Request('https://steadfastcode.tech/api/mcp'), env: envWith(fakeIntake()) });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
  assert.equal((await mcp.onRequestDelete({ request: new Request('https://steadfastcode.tech/api/mcp'), env: envWith(fakeIntake()) })).status, 405);
});

// ---------------------------------------------------------------- the tool list

test('a read-only token is never shown a write tool', async () => {
  const env = envWith(fakeIntake());
  const reads = (await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, READ_TOKEN)).body.result.tools;
  assert.deepEqual(reads.map((t) => t.name), ['steadfast_list_leads', 'steadfast_get_lead', 'steadfast_leads_due', 'steadfast_list_documents', 'steadfast_get_document']);
  assert.ok(reads.every((t) => t.annotations.readOnlyHint), 'every tool a read token sees says it only reads');
  const all = (await rpc(env, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, WRITE_TOKEN)).body.result.tools;
  assert.equal(all.length, 13);
  assert.deepEqual(all.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), [
    'steadfast_add_lead', 'steadfast_set_lead_status', 'steadfast_log_lead_touch', 'steadfast_set_lead_followup',
    'steadfast_add_document', 'steadfast_edit_document', 'steadfast_tick_document_task', 'steadfast_answer_document_question',
  ]);
});

test('every tool says what it does, takes a checked object, and none of them deletes or sends', () => {
  for (const tool of mcp.TOOLS) {
    assert.match(tool.name, /^steadfast_[a-z_]+$/, `${tool.name} is named for this server`);
    assert.ok(tool.description.length > 60, `${tool.name} describes itself`);
    assert.ok([READ, WRITE].includes(tool.grant), `${tool.name} declares a grant`);
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} refuses arguments it does not know`);
    for (const [name, prop] of Object.entries(tool.inputSchema.properties)) {
      assert.ok(prop.type, `${tool.name}.${name} has a type`);
      assert.ok(prop.description || prop.enum, `${tool.name}.${name} is explained`);
    }
    assert.ok(!/delete|remove|email|send|message|text_/.test(tool.name), `${tool.name} is not a delete or a send`);
  }
  assert.equal(toolsFor(leadTools, [READ]).length, 3);
  assert.equal(toolsFor(leadTools, [READ, WRITE]).length, 7);
  assert.equal(toolsFor(mcp.TOOLS, [READ]).length, 5);
});

test('a read token calling a write tool is refused by name, and nothing is written', async () => {
  const intake = fakeIntake();
  const res = await call(envWith(intake), 'steadfast_add_lead', { business: 'Nope Inc' }, READ_TOKEN);
  assert.match(res.body.error.message, /needs the write grant/);
  assert.equal(intake.tables.leads.length, 0);
});

test('initialize answers the version it was asked for when it knows it, and says what it is', async () => {
  const env = envWith(fakeIntake());
  const mine = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(mine.body.result.protocolVersion, '2025-03-26');
  const future = await rpc(env, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01' } });
  assert.equal(future.body.result.protocolVersion, LATEST_PROTOCOL);
  assert.equal(future.body.result.serverInfo.name, 'steadfast-code');
  assert.match(future.body.result.instructions, /outreach board/);
  assert.equal((await rpc(env, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202, 'a notification takes no answer');
  assert.deepEqual((await rpc(env, { jsonrpc: '2.0', id: 2, method: 'ping' })).body.result, {});
  assert.equal((await rpc(env, { jsonrpc: '2.0', id: 3, method: 'resources/list' })).body.error.code, -32601);
});

test('a body that is not JSON, or not a JSON-RPC request, is said so plainly', async () => {
  const env = envWith(fakeIntake());
  const res = await mcp.onRequestPost({ request: new Request('https://steadfastcode.tech/api/mcp', { method: 'POST', headers: { authorization: `Bearer ${WRITE_TOKEN}` }, body: 'not json' }), env });
  assert.equal(res.status, 400);
  assert.equal((await rpc(env, { hello: 'there' })).body.error.code, -32600);
});

// ---------------------------------------------------------------- the duplicate check

test('a website is the host it names, however it is written', () => {
  assert.equal(sameSite('https://www.millerplumbing.test/home'), 'millerplumbing.test');
  assert.equal(sameSite('MillerPlumbing.test'), 'millerplumbing.test');
  assert.equal(sameSite('http://millerplumbing.test?utm_source=x'), 'millerplumbing.test');
  assert.equal(sameSite(''), '');
  assert.notEqual(sameSite('shop.millerplumbing.test'), sameSite('millerplumbing.test'));
});

test('a phone is its last ten digits, and anything shorter matches nothing', () => {
  assert.equal(samePhone('(717) 555-0100'), '7175550100');
  assert.equal(samePhone('+1 717 555 0100'), '7175550100');
  assert.equal(samePhone('555-0100'), '', 'too few digits to be anyone');
  assert.equal(samePhone(null), '');
});

test('a lead is a duplicate by its name, its website or its phone, and the match says which', () => {
  const board = [{ id: 'a', business: 'Miller Plumbing', website: 'https://www.millerplumbing.test/home', phone: '(717) 555-0100', status: 'contacted' }];
  assert.deepEqual(duplicatesOf({ business: 'miller  plumbing!' }, board)[0].matchedOn, ['business name']);
  assert.deepEqual(duplicatesOf({ business: 'Someone Else', website: 'millerplumbing.test' }, board)[0].matchedOn, ['website']);
  assert.deepEqual(duplicatesOf({ business: 'Someone Else', phone: '717-555-0100' }, board)[0].matchedOn, ['phone']);
  assert.deepEqual(duplicatesOf({ business: 'Miller Plumbing', website: 'www.millerplumbing.test', phone: '7175550100' }, board)[0].matchedOn, ['business name', 'website', 'phone']);
  assert.deepEqual(duplicatesOf({ business: 'Smith Roofing', website: 'smithroofing.test', phone: '7175550199' }, board), []);
  assert.deepEqual(duplicatesOf({ business: 'Smith Roofing', phone: '555-0100' }, board), [], 'a short number is not a match');
});

test('adding a lead that is already on the board writes nothing and names the one it found', async () => {
  const intake = fakeIntake({ leads: [lead()] });
  const env = envWith(intake);
  const res = await call(env, 'steadfast_add_lead', { business: 'MILLER PLUMBING', town: 'Lititz' });
  assert.equal(res.body.result.isError, true);
  const said = res.body.result.content[0].text;
  assert.match(said, /Nothing was added/);
  assert.match(said, /Miller Plumbing \(lead-1, new; same business name\)/);
  assert.match(said, /allowDuplicate/);
  assert.equal(intake.tables.leads.length, 1, 'still one lead');

  const anyway = await call(env, 'steadfast_add_lead', { business: 'MILLER PLUMBING', allowDuplicate: true });
  assert.equal(anyway.body.result.isError, undefined);
  assert.equal(intake.tables.leads.length, 2);
  assert.equal(answer(anyway.body).addedDespite[0].id, 'lead-1');
});

test('a new lead lands as a prospect, with its first note logged', async () => {
  const intake = fakeIntake({ leads: [lead()] });
  const res = await call(envWith(intake), 'steadfast_add_lead', { business: 'Smith Roofing', town: 'Manheim', category: 'roofer', website: 'smithroofing.test', notes: 'Met at the chamber breakfast.' });
  const added = answer(res.body).added;
  assert.equal(added.kind, 'prospect');
  assert.equal(added.status, 'new');
  assert.equal(added.website, 'https://smithroofing.test', 'a bare domain is given its scheme');
  assert.equal(intake.tables.lead_touches.at(-1).text, 'Met at the chamber breakfast.');
  assert.equal(intake.tables.lead_touches.at(-1).who, 'mcp', 'the log says a tool wrote it');
  assert.match((await call(envWith(intake), 'steadfast_add_lead', { business: '' })).body.result.content[0].text, /name is required/);
});

// ---------------------------------------------------------------- reading

test('the list filters by status, town, trade, a word and when they were last contacted', async () => {
  const intake = fakeIntake({
    leads: [
      lead(),
      lead({ id: 'lead-2', business: 'Grace Chapel', category: 'church', town: 'Manheim', status: 'contacted', name: 'Ruth', email: 'ruth@example.com', phone: '7175550199', site: null }),
      lead({ id: 'lead-3', business: 'Old Mill Cafe', category: 'cafe', town: 'Lititz', status: 'lost', name: 'Sam', email: 'sam@example.com', phone: null, site: null }),
    ],
    lead_touches: [{ id: 1, lead_id: 'lead-2', at: '2026-12-20T12:00:00.000Z', kind: 'email', text: 'Sent the audit', status: null, who: 'daniel' }],
  });
  const env = envWith(intake);
  const all = answer((await call(env, 'steadfast_list_leads', {}, READ_TOKEN)).body);
  assert.equal(all.matched, 3);
  assert.equal(answer((await call(env, 'steadfast_list_leads', { status: 'active' })).body).matched, 2, 'lost is not active');
  assert.equal(answer((await call(env, 'steadfast_list_leads', { status: 'lost' })).body).leads[0].id, 'lead-3');
  assert.equal(answer((await call(env, 'steadfast_list_leads', { town: 'lititz' })).body).matched, 2);
  assert.equal(answer((await call(env, 'steadfast_list_leads', { category: 'church' })).body).leads[0].id, 'lead-2');
  assert.equal(answer((await call(env, 'steadfast_list_leads', { query: '717 555 0199' })).body).leads[0].id, 'lead-2', 'found on the phone\'s digits');
  assert.equal(answer((await call(env, 'steadfast_list_leads', { lastContactSince: '2026-12-01' })).body).matched, 1, 'only the one that was emailed');
  assert.equal(answer((await call(env, 'steadfast_list_leads', { lastContactBefore: '2026-12-01' })).body).matched, 2, 'never touched is the coldest of all');
  assert.equal(answer((await call(env, 'steadfast_list_leads', { limit: 1 })).body).showing, 1);
  assert.match((await call(env, 'steadfast_list_leads', { status: 'warm' })).body.result.content[0].text, /status must be one of/);
  assert.deepEqual(statusesAsked('new, replied'), { statuses: ['new', 'replied'], unknown: [] });
  assert.equal(statusesAsked('all'), null);
});

test('one lead reads with its whole log, and an id that is not there says so', async () => {
  const intake = fakeIntake({
    leads: [lead({ message: 'Our site is from 2012.' })],
    lead_touches: [{ id: 1, lead_id: 'lead-1', at: '2026-12-10T12:00:00.000Z', kind: 'call', text: 'Left a voicemail', status: null, who: 'daniel' }],
  });
  const got = answer((await call(envWith(intake), 'steadfast_get_lead', { id: 'lead-1' }, READ_TOKEN)).body);
  assert.equal(got.lead.business, 'Miller Plumbing');
  assert.equal(got.lead.message, 'Our site is from 2012.');
  assert.equal(got.touches[0].text, 'Left a voicemail');
  assert.match((await call(envWith(intake), 'steadfast_get_lead', { id: 'nope' }, READ_TOKEN)).body.result.content[0].text, /No lead with id nope/);
});

test('the follow-up list is the active leads whose day has come, soonest first', async () => {
  const intake = fakeIntake({
    leads: [
      lead({ id: 'lead-1', next_at: '2026-12-20', next_step: 'Send the audit', status: 'contacted' }),
      lead({ id: 'lead-2', business: 'Grace Chapel', next_at: '2026-12-18', next_step: 'Call Ruth', status: 'new' }),
      lead({ id: 'lead-3', business: 'Old Mill Cafe', next_at: '2026-12-19', status: 'lost' }),
      lead({ id: 'lead-4', business: 'Smith Roofing', next_at: '2027-02-01', status: 'new' }),
      lead({ id: 'lead-5', business: 'Hess Electric', next_at: null, status: 'new' }),
    ],
  });
  const env = envWith(intake);
  const due = answer((await call(env, 'steadfast_leads_due', { on: '2026-12-21' }, READ_TOKEN)).body);
  assert.deepEqual(due.leads.map((l) => l.id), ['lead-2', 'lead-1'], 'soonest first, and never a lost lead');
  assert.equal(due.leads[0].overdueBy, '3 days');
  assert.equal(answer((await call(env, 'steadfast_leads_due', { on: '2026-12-18' }, READ_TOKEN)).body).leads[0].overdueBy, 'today');
  const undated = answer((await call(env, 'steadfast_leads_due', { on: '2026-12-21', includeUndated: true }, READ_TOKEN)).body);
  assert.deepEqual(undated.noFollowUpSet.map((l) => l.id), ['lead-5']);
  assert.match((await call(env, 'steadfast_leads_due', { on: 'tomorrow' }, READ_TOKEN)).body.result.content[0].text, /must be a date/);
});

// ---------------------------------------------------------------- writing

test('moving a lead logs the move, and moving it where it already is changes nothing', async () => {
  const intake = fakeIntake({ leads: [lead()] });
  const env = envWith(intake);
  const moved = answer((await call(env, 'steadfast_set_lead_status', { id: 'lead-1', status: 'replied', note: 'She called back.' })).body);
  assert.equal(moved.moved, 'New → Replied');
  assert.equal(moved.lead.status, 'replied');
  assert.equal(intake.tables.lead_touches.length, 1);
  assert.equal(intake.tables.lead_touches[0].text, 'New → Replied: She called back.');
  const again = answer((await call(env, 'steadfast_set_lead_status', { id: 'lead-1', status: 'replied' })).body);
  assert.equal(again.unchanged, true);
  assert.equal(intake.tables.lead_touches.length, 1, 'nothing logged twice');
  assert.match((await call(env, 'steadfast_set_lead_status', { id: 'lead-1', status: 'warm' })).body.result.content[0].text, new RegExp(STATUSES[0]));
});

test('a logged call carries the day it happened and moves a new lead to contacted', async () => {
  const intake = fakeIntake({ leads: [lead()] });
  const env = envWith(intake);
  const res = answer((await call(env, 'steadfast_log_lead_touch', { id: 'lead-1', kind: 'call', text: 'Talked to Pat for ten minutes.', at: '2026-12-22', nextStep: 'Send the quote', nextAt: '2026-12-29' })).body);
  assert.equal(res.logged.at, '2026-12-22T12:00:00.000Z', 'noon UTC, so the day reads the same here');
  assert.equal(res.lead.status, 'contacted', 'a first call moves it along on its own');
  assert.equal(res.lead.nextAt, '2026-12-29');
  assert.equal(intake.tables.leads[0].updated_at.slice(0, 4), String(new Date().getUTCFullYear()), 'the row changed now, whatever day the call was');
  assert.match((await call(env, 'steadfast_log_lead_touch', { id: 'lead-1', kind: 'call', text: 'x', at: '2099-01-01' })).body.result.content[0].text, /in the future/);
  assert.match((await call(env, 'steadfast_log_lead_touch', { id: 'lead-1', kind: 'note', text: '' })).body.result.content[0].text, /needs some text/);
});

test('a bare date is noon UTC, a timestamp is itself, and nonsense is refused', () => {
  assert.equal(whenHappened('2026-12-22', new Date('2026-12-26T00:00:00Z')).at, '2026-12-22T12:00:00.000Z');
  assert.equal(whenHappened('2026-12-22T08:30:00Z', new Date('2026-12-26T00:00:00Z')).at, '2026-12-22T08:30:00.000Z');
  assert.match(whenHappened('last tuesday').problem, /must be a date/);
  assert.ok(whenHappened('').at, 'nothing given means now');
});

test('a follow-up is a plan, so it is set without logging a contact', async () => {
  const intake = fakeIntake({ leads: [lead({ next_at: '2026-12-20' })] });
  const env = envWith(intake);
  const set = answer((await call(env, 'steadfast_set_lead_followup', { id: 'lead-1', nextAt: '2027-01-05', nextStep: 'Follow up after the holidays' })).body);
  assert.equal(set.lead.nextAt, '2027-01-05');
  assert.equal(set.lead.nextStep, 'Follow up after the holidays');
  assert.equal(intake.tables.lead_touches.length, 0, 'nothing happened yet');
  assert.equal(answer((await call(env, 'steadfast_set_lead_followup', { id: 'lead-1', nextAt: '' })).body).lead.nextAt, '');
  assert.match((await call(env, 'steadfast_set_lead_followup', { id: 'lead-1' })).body.result.content[0].text, /Give nextAt, nextStep, or both/);
  assert.match((await call(env, 'steadfast_set_lead_followup', { id: 'lead-1', nextAt: 'soon' })).body.result.content[0].text, /must be a date/);
});
