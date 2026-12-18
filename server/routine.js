// The routine on /admin/routine (2026-12-18): the rules behind the page, pure so the tests can
// hold them. The routine itself runs on the steadfast-ai box; the box pushes its state to the
// Kol Emet server, and functions/api/admin/routine/ reads it from there with ROUTINE_VIEW_TOKEN.
// So this page works from anywhere, where the tailnet dashboard only works at home or on the
// tailnet. Daniel asked for one place to check (2026-12-18).
//
// The view's shape is kol-emet's GET /bridge/routine (server/src/routes/routineView.js there).

/** Where the Kol Emet server answers. Overridable for a test deployment. */
export const DEFAULT_ROUTINE_API = 'https://api.kol-emet.danielecker.dev';

export function routineApiBase(env) {
  const configured = String(env?.ROUTINE_API_URL ?? '').trim();
  const base = configured || DEFAULT_ROUTINE_API;
  return base.replace(/\/+$/, '');
}

/**
 * What the page can send: the queue edits, and the tailnet dashboard's other buttons (Daniel,
 * 2026-12-18: "the whole point is for me to be able to do things from the app"). Each is one typed
 * command on the box. Nothing here sends free text or starts a Claude session.
 */
export const QUEUE_ACTIONS = ['promote', 'demote', 'prioritize', 'ack', 'fire', 'retry', 'check', 'resupply'];

const ITEM_ID = /^[A-Z]{2,4}-\d+$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const CHECK_ID = /^[a-z0-9-]{1,64}$/;

/**
 * A queue edit from the page, checked and reduced to what kol-emet takes. Kol-emet and the box
 * check it again; this only saves a round trip and keeps junk off the wire.
 * Returns { body } or { error }.
 */
export function queueRequest(input) {
  const action = String(input?.action ?? '');
  if (!QUEUE_ACTIONS.includes(action)) {
    return { error: `The page can only ${QUEUE_ACTIONS.join(', ')}.` };
  }
  const repo = input.repo == null || input.repo === '' ? null : String(input.repo);
  if (repo != null && !REPO_NAME.test(repo)) {
    return { error: 'That is not a repo name.' };
  }
  if (action === 'ack') {
    const items = Array.isArray(input.items) ? input.items.map(String) : [];
    if (!repo && items.length === 0) {
      return { error: 'Ack needs a repo or the items to ack.' };
    }
    if (items.some((id) => !ITEM_ID.test(id))) {
      return { error: 'Item ids look like SAI-123.' };
    }
    const body = { action };
    if (repo) body.repo = repo;
    if (items.length) body.items = items;
    return { body };
  }
  if (action === 'fire') {
    // Fire now: on its own, aimed at a repo, or aimed at one item in a repo.
    const item = input.id == null || input.id === '' ? null : String(input.id);
    if (item && !repo) {
      return { error: 'A fire aimed at an item needs its repo.' };
    }
    if (item && !ITEM_ID.test(item)) {
      return { error: 'Item ids look like SAI-123.' };
    }
    const body = { action };
    if (repo) body.repo = repo;
    if (item) body.id = item;
    return { body };
  }
  if (action === 'check') {
    const id = String(input.id ?? '');
    if (!CHECK_ID.test(id)) {
      return { error: 'Check ids look like disk-free.' };
    }
    return { body: { action, id } };
  }
  if (!repo) {
    return { error: `${action} needs a repo.` };
  }
  if (action === 'resupply') {
    return { body: { action, repo } };
  }
  const id = String(input.id ?? '');
  if (!ITEM_ID.test(id)) {
    return { error: 'Item ids look like SAI-123.' };
  }
  const body = { action, repo, id };
  if (action === 'prioritize' && input.off === true) body.off = true;
  return { body };
}

/** The order the buckets show in on a repo card, with what each one means. */
export const BUCKETS = [
  { id: 'claimed', label: 'Running', help: 'A fire has claimed it.' },
  { id: 'eligible', label: 'Next up', help: 'In line, in the order the routine takes them.' },
  { id: 'unreviewed', label: 'To review', help: 'Merged and not acked yet. Too many of these and the routine slows down, then stops.' },
  { id: 'proposed', label: 'Proposed', help: 'The routine won’t take these until they’re promoted, by you or by auto-promote.' },
  { id: 'needs-human', label: 'Needs you', help: 'Tagged needs-human. The routine won’t take these.' },
  { id: 'waiting', label: 'Waiting', help: 'Held back by a date or by another item.' },
  { id: 'blocked', label: 'Blocked', help: 'Tried and stopped. The reason is on each one. Retry hands it back to the routine.' },
];

/** An item's bucket, falling back to its state for a box too old to send one. */
export function bucketOf(item) {
  if (item.bucket) return item.bucket;
  if (item.state === 'done') return item.acked ? null : 'unreviewed';
  if (item.state === 'blocked') return 'blocked';
  if (item.state === 'claimed') return 'claimed';
  if (item.needs_human) return 'needs-human';
  if (item.proposed) return 'proposed';
  return 'eligible';
}

/** A repo's items, grouped in BUCKETS order. Empty buckets are left out. Next-up keeps its line order. */
export function groupItems(items = []) {
  const groups = [];
  for (const bucket of BUCKETS) {
    const inBucket = items.filter((item) => bucketOf(item) === bucket.id);
    if (bucket.id === 'eligible') {
      inBucket.sort((a, b) => (a.position ?? 9999) - (b.position ?? 9999));
    }
    if (inBucket.length) groups.push({ ...bucket, items: inBucket });
  }
  return groups;
}

/** What the page can offer on one item, where it sits. */
export function itemActions(item) {
  const bucket = bucketOf(item);
  const actions = [];
  if (bucket === 'eligible') {
    actions.push('fire');
  }
  if (bucket === 'proposed') {
    actions.push('promote');
  }
  if (bucket === 'eligible' || bucket === 'waiting' || bucket === 'proposed') {
    actions.push(item.priority ? 'unprioritize' : 'prioritize');
    actions.push('demote');
  }
  if (bucket === 'unreviewed') {
    actions.push('ack');
  }
  if (bucket === 'blocked') {
    actions.push('retry');
  }
  return actions;
}

/** The live view counts as stale past this; "nothing running" may no longer be true. Kol-emet says the same. */
export const STALE_MINUTES = 15;

/**
 * Everything that needs Daniel, most urgent first. Each is { kind: 'bad' | 'warn', text }.
 * The usage line comes first: an unreadable usage stops every fire (steadfast-ai PR 120).
 */
export function attention(view) {
  const list = [];
  const live = view?.live ?? {};
  const usage = live.status?.usage;
  if (usage?.unreadable) {
    const since = usage.unreadableSince ? ` since ${usage.unreadableSince}` : '';
    const reason = usage.unreadableReason ? ` (${usage.unreadableReason})` : '';
    list.push({ kind: 'bad', text: `The routine can’t read usage${since}${reason}, so no fires run, Fire now included.` });
  }
  if (live.as_of == null) {
    list.push({ kind: 'bad', text: 'The box hasn’t sent a live view yet. Its bridge poller may be down.' });
  } else if (live.stale || (live.age_minutes ?? 0) > STALE_MINUTES) {
    list.push({ kind: 'bad', text: `The box last checked in ${live.age_minutes} minutes ago, so this may be out of date. Its bridge poller may be down.` });
  }
  for (const repo of view?.repos ?? []) {
    const pressure = repo.backpressure;
    if (pressure?.level === 'halt') {
      list.push({ kind: 'bad', text: `${repo.repo} is stopped until you review: ${pressure.count} merged and unacked.` });
    } else if (pressure?.level === 'warn') {
      list.push({ kind: 'warn', text: `${repo.repo} is slowing down: ${pressure.count} merged and unacked.` });
    }
  }
  for (const repo of view?.repos ?? []) {
    for (const item of repo.items ?? []) {
      if (bucketOf(item) === 'blocked') {
        const why = item.blocked_detail ? `: ${firstLine(item.blocked_detail)}` : '';
        list.push({ kind: 'warn', text: `${item.item} in ${repo.repo} is blocked${why}` });
      }
    }
  }
  for (const check of live.status?.checks ?? []) {
    if (!check.ok) {
      const summary = check.summary ? `: ${check.summary}` : '';
      list.push({ kind: 'warn', text: `Check ${check.id} failed${summary}` });
    }
  }
  return list;
}

/** The one-word verdict for the top of the page, and its tone. */
export function verdict(view) {
  const live = view?.live ?? {};
  const urgent = attention(view).some((entry) => entry.kind === 'bad');
  if (urgent) return { tone: 'bad', word: 'Needs you' };
  if ((live.running ?? []).length) return { tone: 'ok', word: 'Running' };
  const eligible = (view?.repos ?? []).some((repo) => (repo.items ?? []).some((item) => bucketOf(item) === 'eligible'));
  if (eligible && live.status?.gate?.ok === false) return { tone: 'warn', word: 'Gated' };
  if (eligible) return { tone: 'ok', word: 'Ready' };
  return { tone: 'warn', word: 'Idle' };
}

/** The usage line: the two meters and the cap the routine stops at, or why there are none. */
export function usageLine(usage) {
  if (!usage) return 'Usage: the box hasn’t sent it yet.';
  if (usage.unreadable) return 'Usage unreadable, so no fires run.';
  const pct = (n) => (n == null ? '—' : `${n}%`);
  const cap = usage.weeklyCapPct != null ? ` (routine stops at ${pct(usage.weeklyCapPct)})` : '';
  return `5-hour ${pct(usage.fiveHourPct)} · week ${pct(usage.weeklyAllPct)}${cap}`;
}

/** "3 min ago", "in 6 min", "just now": for a page glanced at, not read. */
export function relative(isoTime, now = Date.now()) {
  if (!isoTime) return '—';
  const minutes = Math.round((Date.parse(isoTime) - now) / 60000);
  if (minutes === 0) return 'just now';
  if (minutes > 0) return minutes < 120 ? `in ${minutes} min` : `in ${Math.round(minutes / 60)} h`;
  const past = -minutes;
  if (past < 120) return `${past} min ago`;
  if (past < 48 * 60) return `${Math.round(past / 60)} h ago`;
  return `${Math.round(past / 1440)} days ago`;
}

/** The first line of the box's answer, which is what the page shows under a button. */
export function firstLine(text) {
  const line = String(text ?? '').split('\n').find((part) => part.trim());
  return line ? line.trim() : '';
}

/** What a fire's decision means, in words. */
export function fireWords(fire) {
  const items = fire.items ?? [];
  if (items.length) {
    const outcomes = items.map((entry) => `${entry.item} ${entry.ok ? 'shipped' : entry.killed || 'failed'}`);
    return outcomes.join(', ');
  }
  const reasons = (fire.reasons ?? []).join('; ');
  const decision = String(fire.decision ?? 'unknown').replace(/-/g, ' ');
  return reasons ? `${decision}: ${reasons}` : decision;
}

/** Whether a repo's backlog audit is parked, so Run audit now has something to do. */
export function auditParked(repo) {
  return Boolean(repo?.audit?.id && repo.audit.not_before);
}
