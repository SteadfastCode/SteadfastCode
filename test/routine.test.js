// /admin/routine (2026-12-18): the Steadfast AI routine in the admin, read from the Kol Emet
// server. The rules are in server/routine.js; the call to the server is server/routine-api.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { queueRequest, auditParked, groupItems, itemActions, attention, verdict, usageLine, relative, firstLine, fireWords, routineApiBase, DEFAULT_ROUTINE_API } from '../server/routine.js';
import { callRoutineApi } from '../server/routine-api.js';

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const view = (over = {}) => ({
  live: {
    as_of: ago(1), age_minutes: 1, stale: false, running: [], waiting: [], pending_edits: [], fires: [],
    status: {
      usage: { fiveHourPct: 12, weeklyAllPct: 61, weeklyCapPct: 80, unreadable: false },
      gate: { ok: true, reasons: [] },
      checks: [{ id: 'disk-free', ok: true }],
    },
    ...over.live,
  },
  repos: over.repos ?? [{ repo: 'plumb', backpressure: { level: 'ok', count: 0 }, items: [] }],
});

test('only the typed actions get through, with ids and repos checked', () => {
  assert.deepEqual(queueRequest({ action: 'promote', repo: 'plumb', id: 'PLB-12' }), { body: { action: 'promote', repo: 'plumb', id: 'PLB-12' } });
  assert.deepEqual(queueRequest({ action: 'prioritize', repo: 'plumb', id: 'PLB-12', off: true }).body.off, true);
  assert.equal(queueRequest({ action: 'demote', repo: 'plumb', id: 'PLB-12', off: true }).body.off, undefined, 'off is only for priority');
  assert.deepEqual(queueRequest({ action: 'ack', items: ['PLB-3'] }), { body: { action: 'ack', items: ['PLB-3'] } });
  assert.deepEqual(queueRequest({ action: 'ack', repo: 'plumb' }), { body: { action: 'ack', repo: 'plumb' } });
  assert.deepEqual(queueRequest({ action: 'fire' }), { body: { action: 'fire' } });
  assert.deepEqual(queueRequest({ action: 'fire', repo: 'plumb', id: 'PLB-12' }), { body: { action: 'fire', repo: 'plumb', id: 'PLB-12' } });
  assert.deepEqual(queueRequest({ action: 'retry', repo: 'plumb', id: 'PLB-12' }), { body: { action: 'retry', repo: 'plumb', id: 'PLB-12' } });
  assert.deepEqual(queueRequest({ action: 'check', id: 'disk-free', repo: 'plumb' }), { body: { action: 'check', id: 'disk-free' } });
  assert.deepEqual(queueRequest({ action: 'resupply', repo: 'plumb' }), { body: { action: 'resupply', repo: 'plumb' } });
  for (const bad of [
    { action: 'add', repo: 'plumb', title: 'x' },
    { action: 'session.start', repo: 'plumb', id: 'PLB-12' },
    { action: 'fire', id: 'PLB-12' },
    { action: 'check', id: 'Disk; rm' },
    { action: 'resupply' },
    { action: 'promote', repo: 'plumb', id: 'plb-12' },
    { action: 'promote', id: 'PLB-12' },
    { action: 'promote', repo: 'a b', id: 'PLB-12' },
    { action: 'ack' },
    { action: 'ack', items: ['$(rm)'] },
  ]) {
    assert.ok(queueRequest(bad).error, JSON.stringify(bad));
  }
});

test('items group in the order the page shows them, next-up in line order', () => {
  const groups = groupItems([
    { item: 'A-3', bucket: 'eligible', position: 2 },
    { item: 'A-1', bucket: 'eligible', position: 1 },
    { item: 'A-9', bucket: 'proposed' },
    { item: 'A-5', state: 'done', acked: false },
    { item: 'A-6', state: 'done', acked: true },
    { item: 'A-7', state: 'blocked' },
  ]);
  assert.deepEqual(groups.map((g) => g.id), ['eligible', 'unreviewed', 'proposed', 'blocked']);
  assert.deepEqual(groups[0].items.map((i) => i.item), ['A-1', 'A-3']);
});

test('each item offers only the edits that fit where it sits', () => {
  assert.deepEqual(itemActions({ bucket: 'proposed' }), ['promote', 'prioritize', 'demote']);
  assert.deepEqual(itemActions({ bucket: 'eligible', priority: true }), ['fire', 'unprioritize', 'demote']);
  assert.deepEqual(itemActions({ bucket: 'unreviewed' }), ['ack']);
  assert.deepEqual(itemActions({ bucket: 'claimed' }), []);
  assert.deepEqual(itemActions({ bucket: 'blocked' }), ['retry']);
  assert.deepEqual(itemActions({ bucket: 'needs-human' }), []);
});

test('unreadable usage is the first thing the page says, and it turns the verdict red', () => {
  const v = view({ live: { status: { usage: { unreadable: true, unreadableSince: '2026-12-18T09:00:00Z', unreadableReason: 'no week line' }, gate: { ok: false }, checks: [] } } });
  const first = attention(v)[0];
  assert.equal(first.kind, 'bad');
  assert.match(first.text, /can’t read usage since 2026-12-18T09:00:00Z \(no week line\), so no fires run/);
  assert.deepEqual(verdict(v), { tone: 'bad', word: 'Needs you' });
  assert.equal(usageLine(v.live.status.usage), 'Usage unreadable, so no fires run.');
});

test('a box that has gone quiet is flagged, and so is one that never spoke', () => {
  assert.match(attention(view({ live: { as_of: ago(40), age_minutes: 40, stale: true } }))[0].text, /40 minutes ago/);
  assert.match(attention(view({ live: { as_of: null, age_minutes: null } }))[0].text, /hasn’t sent a live view/);
});

test('backpressure, blocked items and failed checks all need you', () => {
  const v = view({
    live: { status: { usage: { unreadable: false }, gate: { ok: true }, checks: [{ id: 'cert', ok: false, summary: 'expires soon' }] } },
    repos: [
      { repo: 'plumb', backpressure: { level: 'halt', count: 9 }, items: [{ item: 'PLB-1', state: 'blocked', blocked_detail: 'tests failed\nlong tail' }] },
      { repo: 'tethered', backpressure: { level: 'warn', count: 4 }, items: [] },
    ],
  });
  const texts = attention(v).map((a) => `${a.kind}: ${a.text}`);
  assert.deepEqual(texts, [
    'bad: plumb is stopped until you review: 9 merged and unacked.',
    'warn: tethered is slowing down: 4 merged and unacked.',
    'warn: PLB-1 in plumb is blocked: tests failed',
    'warn: Check cert failed: expires soon',
  ]);
});

test('the verdict: running, gated, ready, idle', () => {
  assert.equal(verdict(view({ live: { running: [{ repo: 'plumb' }] } })).word, 'Running');
  const eligible = [{ repo: 'plumb', items: [{ item: 'PLB-2', bucket: 'eligible' }] }];
  assert.equal(verdict(view({ repos: eligible, live: { status: { usage: {}, gate: { ok: false }, checks: [] } } })).word, 'Gated');
  assert.equal(verdict(view({ repos: eligible })).word, 'Ready');
  assert.equal(verdict(view()).word, 'Idle');
});

test('the small words: usage, times, first lines and fires', () => {
  assert.equal(usageLine({ fiveHourPct: 12, weeklyAllPct: 61, weeklyCapPct: 80 }), '5-hour 12% · week 61% (routine stops at 80%)');
  assert.equal(relative(ago(5)), '5 min ago');
  assert.equal(relative(new Date(Date.now() + 6 * 60_000).toISOString()), 'in 6 min');
  assert.equal(relative(null), '—');
  assert.equal(firstLine('\nRan `orchestrator queue promote` (exit 0).\n\n{ }'), 'Ran `orchestrator queue promote` (exit 0).');
  assert.equal(fireWords({ decision: 'gate-closed', reasons: ['Daniel active'] }), 'gate closed: Daniel active');
  assert.equal(fireWords({ decision: 'ran', items: [{ item: 'A-1', ok: true }, { item: 'A-2', ok: false, killed: 'timeout' }] }), 'A-1 shipped, A-2 timeout');
});

test('the server call carries the token, and says plainly when it can’t be made', async () => {
  assert.equal(routineApiBase({}), DEFAULT_ROUTINE_API);
  assert.equal(routineApiBase({ ROUTINE_API_URL: 'https://example.test/' }), 'https://example.test');
  const missing = await callRoutineApi({}, '/bridge/routine');
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /ROUTINE_VIEW_TOKEN/);
  let seen = null;
  const ok = await callRoutineApi({ ROUTINE_VIEW_TOKEN: 't0k' }, '/bridge/routine', {}, async (url, init) => {
    seen = { url, auth: init.headers.authorization };
    return new Response(JSON.stringify({ live: {}, repos: [] }), { status: 200 });
  });
  assert.deepEqual(seen, { url: `${DEFAULT_ROUTINE_API}/bridge/routine`, auth: 'Bearer t0k' });
  assert.equal(ok.status, 200);
  const refused = await callRoutineApi({ ROUTINE_VIEW_TOKEN: 't0k' }, '/bridge/routine/queue', { method: 'POST', body: '{}' }, async () => new Response(JSON.stringify({ error: 'BAD_REQUEST', detail: 'unknown repo' }), { status: 400 }));
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /unknown repo/);
  const down = await callRoutineApi({ ROUTINE_VIEW_TOKEN: 't0k' }, '/bridge/routine', {}, async () => { throw new Error('connect refused'); });
  assert.equal(down.status, 502);
});

test('the token stays on the server: the page never names it', () => {
  const page = fs.readFileSync('src/pages/admin/routine.astro', 'utf8');
  assert.doesNotMatch(page, /ROUTINE_VIEW_TOKEN/);
  assert.match(page, /fetch\('\/api\/admin' \+ path/);
});

test('Run audit now shows only where the audit is parked', () => {
  assert.equal(auditParked({ audit: { id: 'SAI-99', not_before: '2026-12-25' } }), true);
  assert.equal(auditParked({ audit: { id: 'SAI-99', not_before: null } }), false);
  assert.equal(auditParked({ audit: null }), false);
});
