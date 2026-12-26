// /admin/routine (2026-12-18): the Steadfast AI routine in the admin, read from the Kol Emet
// server. The rules are in server/routine.js; the call to the server is server/routine-api.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { queueRequest, auditParked, groupItems, itemActions, attention, attentionSummary, clip, fireStatus, parseHidden, toggleHidden, withoutHidden, verdict, usageLine, relative, firstLine, answerLine, fireWords, routineApiBase, DEFAULT_ROUTINE_API } from '../server/routine.js';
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
    { item: 'A-5', state: 'done', acked: false, completed_at: '2026-12-20T00:00:00Z' },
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

test('Needs you folds to one line per repo, stopped first, page-wide warnings above', () => {
  const v = view({
    live: { status: { usage: { unreadable: false }, gate: { ok: true }, checks: [{ id: 'cert', ok: false, summary: 'expires soon' }] } },
    repos: [
      { repo: 'kol-emet', backpressure: { level: 'warn', count: 22 }, items: [] },
      { repo: 'plumb', backpressure: { level: 'halt', count: 9 }, items: [{ item: 'PLB-1', state: 'blocked', blocked_detail: 'tests failed\nlong tail' }] },
      { repo: 'quiet', backpressure: { level: 'ok', count: 0 }, items: [] },
      { repo: 'tethered', backpressure: { level: 'ok', count: 1 }, items: [{ item: 'TTH-2', state: 'blocked', blocked_detail: 'needs a key' }] },
    ],
  });
  const summary = attentionSummary(v);
  assert.deepEqual(summary.general.map((g) => g.text), ['Check cert failed: expires soon']);
  assert.deepEqual(summary.repos.map((r) => r.repo), ['plumb', 'kol-emet', 'tethered'], 'quiet repos are left out');
  assert.deepEqual(summary.repos[0], { repo: 'plumb', kind: 'bad', pressure: { level: 'halt', count: 9 }, blocked: [{ id: 'PLB-1', why: 'tests failed' }] });
  assert.equal(summary.repos[2].pressure, null);
});

test('clip drops the box’s own tail and cuts at a word', () => {
  assert.equal(clip('short', 90), 'short');
  assert.equal(clip('already-done: EXP-067 shipped every deliverable ... [+814 chars]', 90), 'already-done: EXP-067 shipped every deliverable');
  const long = clip('one two three four five six seven eight nine ten eleven twelve', 30);
  assert.ok(long.length <= 31 && long.endsWith('…'), long);
  assert.ok(!/\s…$/.test(long));
});

test('a Fire button knows when its fire is running, the repo is busy, or a press waits (cancellable)', () => {
  const live = {
    running: [{ repo: 'plumb', item: 'PLB-1' }],
    waiting: [{ id: '20261223T042500Z-ab12', repo: 'tethered', item: 'TTH-4' }],
  };
  assert.deepEqual(fireStatus(live, 'plumb'), { state: 'running' });
  assert.deepEqual(fireStatus(live, 'plumb', 'PLB-1'), { state: 'running' });
  assert.deepEqual(fireStatus(live, 'plumb', 'PLB-2'), { state: 'busy' });
  assert.deepEqual(fireStatus(live, 'tethered', 'TTH-4'), { state: 'waiting', pressId: '20261223T042500Z-ab12' });
  assert.deepEqual(fireStatus(live, 'tethered'), { state: 'waiting', pressId: '20261223T042500Z-ab12' });
  assert.deepEqual(fireStatus(live, 'tethered', 'TTH-5'), { state: 'free' });
  assert.deepEqual(fireStatus({}, 'quiet'), { state: 'free' });
});

test('cancel goes through with a press id, never a timer fire’s', () => {
  assert.deepEqual(queueRequest({ action: 'cancel', id: '20261223T042500Z-ab12' }), { body: { action: 'cancel', id: '20261223T042500Z-ab12' } });
  assert.ok(queueRequest({ action: 'cancel', id: 'timer-20261223' }).error);
  assert.ok(queueRequest({ action: 'cancel' }).error);
});

test('hidden repos: stored forgivingly, toggled, and kept out of the view', () => {
  assert.deepEqual(parseHidden('["leoai","bad name!",3]'), ['leoai', '3']);
  assert.deepEqual(parseHidden('not json'), []);
  assert.deepEqual(parseHidden(null), []);
  assert.deepEqual(toggleHidden(['plumb'], 'leoai', true), ['leoai', 'plumb']);
  assert.deepEqual(toggleHidden(['leoai', 'plumb'], 'leoai', true), ['leoai', 'plumb']);
  assert.deepEqual(toggleHidden(['leoai', 'plumb'], 'leoai', false), ['plumb']);
  const v = view({ repos: [{ repo: 'leoai', backpressure: { level: 'halt', count: 49 }, items: [] }, { repo: 'plumb', backpressure: { level: 'ok', count: 0 }, items: [] }] });
  const { view: shown, hiddenRepos } = withoutHidden(v, ['leoai']);
  assert.deepEqual(shown.repos.map((r) => r.repo), ['plumb']);
  assert.deepEqual(hiddenRepos.map((r) => r.repo), ['leoai']);
  assert.equal(verdict(shown).word === 'Needs you', false, 'a hidden stopped repo no longer turns the page red');
});

// 2026-12-26: Daniel acked six repos and the page answered each with the command it had run.
test('the note under a button says what the box did, not which command it ran', () => {
  const acked = 'Ran `orchestrator ack expiry-tracker --source bridge --text` (exit 0).\n\nAcked 2 item(s): EXP-119, EXP-120.\nexpiry-tracker: 2 acked · 4178408';
  assert.equal(answerLine(acked), 'Acked 2 item(s): EXP-119, EXP-120.');
  const nothing = 'Ran `orchestrator ack leoai --source bridge --text` (exit 0).\n\nAcked 0 item(s).\nleoai: 0 acked (nothing unreviewed)';
  assert.equal(answerLine(nothing), 'Acked 0 item(s).');
  const json = 'Ran `orchestrator queue promote plumb PLB-001 --confirm PLB-001` (exit 0).\n\n{\n  "ok": true\n}';
  assert.equal(answerLine(json), 'Ran `orchestrator queue promote plumb PLB-001 --confirm PLB-001` (exit 0).');
  const silent = 'Ran `orchestrator fire-now` (exit 0).\n\n(no output)';
  assert.equal(answerLine(silent), 'Ran `orchestrator fire-now` (exit 0).');
  const failed = 'Failed `orchestrator ack plumb --source bridge --text` (exit 1).\n\nplumb: nothing acked — push to main kept racing';
  assert.equal(answerLine(failed), 'Failed: plumb: nothing acked — push to main kept racing');
  assert.equal(answerLine('I could not handle that: unknown command'), 'I could not handle that: unknown command');
  assert.ok(answerLine(`Ran \`orchestrator ack x --text\` (exit 0).\n\nAcked 40 item(s): ${Array.from({ length: 40 }, (_, i) => `EXP-${100 + i}`).join(', ')}.`).length <= 111);
});

test('a done item with no merge on record is not waiting for review', () => {
  const items = [
    { item: 'LEO-181', state: 'done', acked: false, completed_at: '2026-12-24T06:59:21Z' },
    { item: 'LEO-005', state: 'done', acked: false, completed_at: null },
    { item: 'LEO-100', state: 'done', acked: true, completed_at: '2026-12-01T00:00:00Z' },
  ];
  const unreviewed = groupItems(items).find((group) => group.id === 'unreviewed');
  assert.deepEqual(unreviewed.items.map((item) => item.item), ['LEO-181']);
});

// 2026-12-26: "Needs you needs updated. All I can do is look at a list."
test('settle: many ids, one of three ways, checked before it leaves the site', async () => {
  const { SETTLE_MAX, settleConfirm } = await import('../server/routine.js');
  assert.deepEqual(queueRequest({ action: 'settle', repo: 'turtillery', items: ['TUR-001', 'TUR-002', 'TUR-001'], as: 'routine' }), { body: { action: 'settle', repo: 'turtillery', items: ['TUR-001', 'TUR-002'], as: 'routine' } });
  assert.ok(queueRequest({ action: 'settle', repo: 'turtillery', items: ['TUR-001'], as: 'delete' }).error);
  assert.ok(queueRequest({ action: 'settle', repo: 'turtillery', items: [], as: 'done' }).error);
  assert.ok(queueRequest({ action: 'settle', items: ['TUR-001'], as: 'done' }).error);
  assert.ok(queueRequest({ action: 'settle', repo: 'turtillery', items: ['rm -rf'], as: 'done' }).error);
  assert.ok(queueRequest({ action: 'settle', repo: 'turtillery', items: Array.from({ length: SETTLE_MAX + 1 }, (_, i) => `TUR-${i + 1}`), as: 'dropped' }).error);
  assert.equal(settleConfirm('routine', ['TUR-001']), 'Give TUR-001 to the routine? It may take it on the next fire.');
  assert.equal(settleConfirm('done', ['TUR-001', 'TUR-002']), 'Close 2 items as done? They leave the queue.');
  assert.equal(settleConfirm('dropped', ['TUR-001']), 'Drop TUR-001? It leaves the queue undone, and anything waiting on it stops waiting.');
});

test('what waits on Daniel is sorted by why, and an item with no kind reads as no reason on record', async () => {
  const { groupHuman } = await import('../server/routine.js');
  const groups = groupHuman([
    { item: 'A-1', human_kind: 'unexplained' },
    { item: 'A-2', human_kind: 'handed-back' },
    { item: 'A-3', human_kind: null },
    { item: 'A-4', human_kind: 'off-limits' },
    { item: 'A-5', human_kind: 'something-new' },
  ]);
  assert.deepEqual(groups.map((group) => [group.id, group.items.map((item) => item.item)]), [
    ['handed-back', ['A-2']],
    ['off-limits', ['A-4']],
    ['unexplained', ['A-1', 'A-3', 'A-5']],
  ]);
  assert.equal(groups.at(-1).could, true);
});

// 2026-12-26: "they say already done but the only option is to retry."
test('a blocked item whose run found the work already there is recognised by its reason', async () => {
  const { alreadyDone } = await import('../server/routine.js');
  assert.equal(alreadyDone({ blocked_detail: 'already-done: closed by FRD-107 (commit e555203)' }), true);
  assert.equal(alreadyDone({ blocked_detail: 'already-done — shipped by hand 2026-10-30' }), true);
  assert.equal(alreadyDone({ blocked_detail: 'run failed (exit 1) (after 15 min)' }), false);
  assert.equal(alreadyDone({ blocked_detail: null }), false);
});

// Daniel, 2026-12-26: "Add a supercharge mode where I can allow the box to take on more to catch
// up to weekly usage rates."
test('supercharge: the page offers the switch only when the week is behind, and says what it does', async () => {
  const { superchargeCard, queueRequest } = await import('../server/routine.js');
  const now = Date.parse('2026-12-26T06:00:00Z');
  assert.equal(superchargeCard(null), null);
  assert.equal(superchargeCard(undefined), null);

  const behind = superchargeCard({ on: false, pacePct: 86.7, weeklyPct: 35, behindPct: 51.7, endsWhenWithinPct: 3, lastOff: null }, now);
  assert.equal(behind.line, 'The week is at 35% against a pace of 86.7%: 51.7 points behind.');
  assert.equal(behind.button.on, true);
  assert.equal(behind.button.label, 'Supercharge');
  assert.match(behind.button.confirm, /weekly pace and reserve stay/);

  const onPace = superchargeCard({ on: false, pacePct: 40, weeklyPct: 39, behindPct: 1, endsWhenWithinPct: 3, lastOff: { at: '2026-12-26T04:00:00Z', reason: 'caught up: the week is at 38% and the pace is 40%' } }, now);
  assert.equal(onPace.button, null);
  assert.match(onPace.line, /nothing to catch up\. Supercharge last ended 2 h ago: caught up/);

  const running = superchargeCard({ on: true, onAt: '2026-12-26T05:30:00Z', pacePct: 86.7, weeklyPct: 41, behindPct: 45.7, endsWhenWithinPct: 3, released: 7 }, now);
  assert.equal(running.on, true);
  assert.match(running.line, /^Supercharge is on, since 30 min ago\. The week is at 41% against a pace of 86\.7%\. It has sent 7 Needs you items back to the routine\./);
  assert.deepEqual([running.button.on, running.button.label], [false, 'Turn supercharge off']);

  // No reading yet: say so and offer nothing.
  const unknown = superchargeCard({ on: false, pacePct: 50, weeklyPct: null, behindPct: null }, now);
  assert.deepEqual([unknown.button, unknown.line], [null, 'The week’s usage hasn’t been read yet; the pace is 50%.']);

  assert.deepEqual(queueRequest({ action: 'supercharge', on: true }), { body: { action: 'supercharge', on: true } });
  assert.deepEqual(queueRequest({ action: 'supercharge', on: false }), { body: { action: 'supercharge', on: false } });
  assert.ok(queueRequest({ action: 'supercharge' }).error);
  assert.ok(queueRequest({ action: 'supercharge', on: 'true' }).error);
});

// Daniel, 2026-12-26: "add a pull down to refresh on the routine view in the app."
test('pull to refresh: nothing for a twitch, a label while pulling, ready past the line', async () => {
  const { pullState, PULL_TRIGGER_PX } = await import('../server/routine.js');
  assert.deepEqual(pullState(0), { showing: false, ready: false, offsetPx: 0, label: 'Pull to refresh' });
  assert.equal(pullState(-40).showing, false, 'dragging up is not a pull');
  assert.deepEqual(pullState(60), { showing: true, ready: false, offsetPx: 30, label: 'Pull to refresh' });
  assert.deepEqual(pullState(PULL_TRIGGER_PX), { showing: true, ready: true, offsetPx: 70, label: 'Let go to refresh' });
  assert.equal(pullState(900).offsetPx, 91, 'the strip stops instead of following a long drag down the screen');
  assert.equal(pullState('junk').showing, false);
});
