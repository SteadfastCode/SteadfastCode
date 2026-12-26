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
export const QUEUE_ACTIONS = ['promote', 'demote', 'prioritize', 'ack', 'fire', 'cancel', 'retry', 'check', 'resupply', 'settle', 'supercharge'];

const ITEM_ID = /^[A-Z]{2,4}-\d+$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const CHECK_ID = /^[a-z0-9-]{1,64}$/;
// A Fire-now press's id, from the live view's waiting list. Never a timer fire's.
const PRESS_ID = /^(?!timer-)[A-Za-z0-9-]{1,80}$/;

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
  if (action === 'supercharge') {
    // The box's catch-up mode: on or off. What the mode means and when it ends is the box's.
    if (typeof input.on !== 'boolean') {
      return { error: 'Supercharge is either on or off.' };
    }
    return { body: { action, on: input.on } };
  }
  if (action === 'cancel') {
    // Cancel a Fire-now press that hasn't claimed yet; the box says no once it has.
    const id = String(input.id ?? '');
    if (!PRESS_ID.test(id)) {
      return { error: 'Cancel needs the press id from the waiting list.' };
    }
    return { body: { action, id } };
  }
  if (action === 'settle') {
    // Many open items at once, each settled the same way (the Needs you list, 2026-12-26).
    const items = Array.isArray(input.items) ? [...new Set(input.items.map(String))] : [];
    if (!repo) {
      return { error: 'Settle needs a repo.' };
    }
    if (!items.length) {
      return { error: 'Pick at least one item.' };
    }
    if (items.length > SETTLE_MAX) {
      return { error: `At most ${SETTLE_MAX} items at once.` };
    }
    if (items.some((id) => !ITEM_ID.test(id))) {
      return { error: 'Item ids look like SAI-123.' };
    }
    const as = String(input.as ?? '');
    if (!SETTLE_WAYS[as]) {
      return { error: 'Settle an item as routine, done or dropped.' };
    }
    return { body: { action, repo, items, as } };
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

/** How many items one tap settles. Kol-emet and the box hold the same line. */
export const SETTLE_MAX = 60;

/**
 * The three things Daniel can do with an item that waits on him, with the words the page uses.
 * `confirm` is the note under the button after the first tap; {what} is "TUR-001" or "5 items".
 */
export const SETTLE_WAYS = {
  routine: { label: 'Give to the routine', confirm: 'Give {what} to the routine? It may take {them} on the next fire.' },
  done: { label: 'I did it', confirm: 'Close {what} as done? {They} leave{s} the queue.' },
  dropped: { label: 'Drop', confirm: 'Drop {what}? {They} leave{s} the queue undone, and anything waiting on {them} stops waiting.' },
};

/** Whether a blocked item's run stopped because it found the work already there. The box's runs open the reason with "already-done". */
export function alreadyDone(item) {
  return /^\s*already[- ]done\b/i.test(String(item?.blocked_detail ?? ''));
}

/** A settle button's confirm line for one item (its id) or several (a count). */
export function settleConfirm(way, ids) {
  const one = ids.length === 1;
  return SETTLE_WAYS[way].confirm
    .replace('{what}', one ? ids[0] : `${ids.length} items`)
    .replaceAll('{them}', one ? 'it' : 'them')
    .replace('{They}', one ? 'It' : 'They')
    .replace('{s}', one ? 's' : '');
}

/**
 * Why an item waits on Daniel, as the box sorted it (steadfast-ai lib/routineFacts.js
 * needsHumanReason), in the order the page lists them: the ones with an answer on record first.
 * `could` marks the kinds the routine can usually just take.
 */
export const HUMAN_KINDS = [
  { id: 'handed-back', label: 'A run handed these back', help: 'The routine tried and found it needs something it may not do. The reason is on each one. These want a session, or you.', could: false },
  { id: 'off-limits', label: 'Off-limits to the routine', help: 'The text names a path or a service the routine may not change. Given to the routine, it would hand them straight back.', could: false },
  { id: 'vetoed', label: 'You demoted these', help: 'You took these away from the routine yourself.', could: false },
  { id: 'unexplained', label: 'No reason on record', help: 'Tagged when they were written, and nothing in the text is off-limits. If one doesn’t need a phone, a console or a decision from you, the routine can take it.', could: true },
];

/** A repo's needs-human items under HUMAN_KINDS, empty kinds left out. An unknown or missing kind reads as no reason on record. */
export function groupHuman(items = []) {
  const known = new Set(HUMAN_KINDS.map((kind) => kind.id));
  const kindOf = (item) => (known.has(item.human_kind) ? item.human_kind : 'unexplained');
  const groups = [];
  for (const kind of HUMAN_KINDS) {
    const inKind = items.filter((item) => kindOf(item) === kind.id);
    if (inKind.length) groups.push({ ...kind, items: inKind });
  }
  return groups;
}

/** The order the buckets show in on a repo card, with what each one means. */
export const BUCKETS = [
  { id: 'claimed', label: 'Running', help: 'A fire has claimed it.' },
  { id: 'eligible', label: 'Next up', help: 'In line, in the order the routine takes them.' },
  { id: 'unreviewed', label: 'To review', help: 'Merged and not acked yet. Too many of these and the routine slows down, then stops.' },
  { id: 'proposed', label: 'Proposed', help: 'The routine won’t take these until they’re promoted, by you or by auto-promote.' },
  { id: 'needs-human', label: 'Needs you', help: 'Tagged needs-human. The routine won’t take these.' },
  { id: 'waiting', label: 'Waiting', help: 'Held back by a date or by another item.' },
  { id: 'blocked', label: 'Blocked', help: 'Tried and stopped. The reason is on each one. Retry hands it back to the routine; Close takes one that’s already done off the list.' },
];

/** An item's bucket, falling back to its state for a box too old to send one. */
export function bucketOf(item) {
  if (item.bucket) return item.bucket;
  // Done, not acked, and merged: that is what the box counts as waiting for review. A done item
  // with no merge on record (closed by hand, or blocked and then ticked off) has nothing to ack,
  // and counting it made the button say "Ack all 44" beside "41 to review" (2026-12-26).
  if (item.state === 'done') return item.acked || !item.completed_at ? null : 'unreviewed';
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

/**
 * The same facts as attention(), folded for the page (Daniel, 2026-12-23: "I have to scroll past
 * all this needs you stuff to get to anything to do"): one row per repo that needs him, with its
 * review backlog and its blocked items by id, and the few page-wide warnings above them. The
 * blocked reasons themselves stay in each repo's Blocked list, a tap away.
 */
export function attentionSummary(view) {
  const live = view?.live ?? {};
  // Usage, a quiet box and failed checks: everything attention() says that isn't about a repo.
  const general = attention({ live, repos: [] });
  const repos = [];
  for (const repo of view?.repos ?? []) {
    const level = repo.backpressure?.level;
    const pressure = level === 'halt' || level === 'warn' ? { level, count: repo.backpressure.count } : null;
    const blocked = (repo.items ?? [])
      .filter((item) => bucketOf(item) === 'blocked')
      .map((item) => ({ id: item.item, why: clip(firstLine(item.blocked_detail), 90) }));
    if (!pressure && !blocked.length) continue;
    repos.push({ repo: repo.repo, kind: level === 'halt' ? 'bad' : 'warn', pressure, blocked });
  }
  // Stopped repos first; within each kind they keep the box's order, which is by name.
  const stopped = repos.filter((entry) => entry.kind === 'bad');
  const slowing = repos.filter((entry) => entry.kind !== 'bad');
  return { general, repos: [...stopped, ...slowing] };
}

/** A short form of a long line: the box's own "[+N chars]" tail dropped, cut at a word. */
export function clip(text, max) {
  const plain = String(text ?? '').replace(/\s*\.\.\.\s*\[\+\d+ chars\]\s*$/, '').trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.(—-]+$/, '')}…`;
}

/**
 * Whether a Fire button can be pressed (Daniel, 2026-12-23: "these buttons should probably be
 * disabled after firing. Maybe replaced with a cancel before a certain point?"). Without `item`
 * it answers for the repo's Fire; with it, for that item's Fire on this.
 *   free     nothing in the way
 *   running  a fire is working this item (or, for the repo, any item): it can't be cancelled,
 *            because it has claimed; it finishes or blocks on its own
 *   busy     the repo's one fire is on another item, so the box would refuse
 *   waiting  a press aimed here is waiting for a slot; `pressId` is what Cancel sends
 */
export function fireStatus(live, repo, item = null) {
  const running = (live?.running ?? []).filter((run) => run.repo === repo);
  if (running.some((run) => !item || run.item === item)) return { state: 'running' };
  if (running.length) return { state: 'busy' };
  const press = (live?.waiting ?? []).find((w) => w.repo === repo && (!item || w.item === item));
  if (press) return { state: 'waiting', pressId: press.id };
  return { state: 'free' };
}

/**
 * Repos Daniel hid from the page (2026-12-23: "a way to hide or archive repos"). Kept in the
 * INTAKE settings table as a JSON list under HIDDEN_REPOS_KEY, so the phone and the laptop agree.
 * Hiding is the page's only: the routine still works the repo. Stopping it there is a change to
 * the repo's file in steadfast-ai's orchestrator/repos/.
 */
export const HIDDEN_REPOS_KEY = 'routineHiddenRepos';

/** The stored list, read forgivingly: anything that isn't a list of repo names is no list. */
export function parseHidden(value) {
  try {
    const list = JSON.parse(value ?? '[]');
    return Array.isArray(list) ? list.map(String).filter((name) => REPO_NAME.test(name)) : [];
  } catch {
    return [];
  }
}

/** The list after hiding or showing one repo, sorted and without repeats. */
export function toggleHidden(list, repo, hidden) {
  const rest = list.filter((name) => name !== repo);
  return (hidden ? [...rest, repo] : rest).sort();
}

/** The view with the hidden repos taken out, and those repos by themselves for the page's footer. */
export function withoutHidden(view, hidden) {
  const set = new Set(hidden ?? []);
  const repos = view?.repos ?? [];
  return {
    view: { ...view, repos: repos.filter((repo) => !set.has(repo.repo)) },
    hiddenRepos: repos.filter((repo) => set.has(repo.repo)),
  };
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

/** How far, in pixels of finger travel, a pull must go before letting go refreshes the page. */
export const PULL_TRIGGER_PX = 140;

/**
 * Pull down to refresh (Daniel, 2026-12-26). Given how far the finger has dragged down from the
 * top of the page, where the "pull to refresh" strip sits and what it says. The strip follows at
 * half the finger's speed and stops, so a long drag doesn't push it down the screen.
 */
export function pullState(dragPx) {
  const drag = Math.max(0, Number(dragPx) || 0);
  const ready = drag >= PULL_TRIGGER_PX;
  return {
    showing: drag > 8,
    ready,
    offsetPx: Math.round(Math.min(drag, PULL_TRIGGER_PX * 1.3) / 2),
    label: ready ? 'Let go to refresh' : 'Pull to refresh',
  };
}

/**
 * The supercharge line and its switch (Daniel, 2026-12-26: "allow the box to take on more to catch
 * up to weekly usage rates"). The box sends whether the mode is on and how far the week is behind
 * its pace; this turns that into one sentence, a button and what the first tap says.
 * Returns null for a box that sends no card yet, and no button when there is nothing to catch up.
 */
export function superchargeCard(supercharge, now = Date.now()) {
  if (!supercharge || typeof supercharge.on !== 'boolean') return null;
  const pct = (n) => (n == null ? 'unknown' : `${n}%`);
  const standing = supercharge.weeklyPct == null
    ? `The week’s usage hasn’t been read yet; the pace is ${pct(supercharge.pacePct)}`
    : `The week is at ${pct(supercharge.weeklyPct)} against a pace of ${pct(supercharge.pacePct)}`;
  const within = supercharge.endsWhenWithinPct ?? 3;
  if (supercharge.on) {
    const released = supercharge.released ? ` It has sent ${supercharge.released} Needs you ${supercharge.released === 1 ? 'item' : 'items'} back to the routine.` : '';
    return {
      on: true,
      line: `Supercharge is on, since ${relative(supercharge.onAt, now)}. ${standing}.${released} It turns itself off within ${within} points of the pace, or at the weekly reset.`,
      button: { on: false, label: 'Turn supercharge off', confirm: 'Turn supercharge off? The routine goes back to its normal limits. What it already took on stays.' },
    };
  }
  const ended = supercharge.lastOff ? ` Supercharge last ended ${relative(supercharge.lastOff.at, now)}: ${supercharge.lastOff.reason}.` : '';
  const behind = supercharge.behindPct;
  if (behind == null || behind <= within) {
    const where = behind == null ? `${standing}.` : `${standing}, so there is nothing to catch up.`;
    return { on: false, line: `${where}${ended}`, button: null };
  }
  return {
    on: false,
    line: `${standing}: ${behind} points behind.${ended}`,
    button: {
      on: true,
      label: 'Supercharge',
      confirm: 'Turn supercharge on? Proposals skip the 2-day wait, the routine looks through the Needs you items nobody explained and takes the ones that don’t need you, and more runs go at once, on Fable while its own week has room. The weekly pace and reserve stay as they are. It turns itself off when the week catches up or resets.',
    },
  };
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

/**
 * What the box said a button did, for the note under it. The box's answer opens with the command
 * it ran ("Ran `orchestrator ack …` (exit 0).") and then gives the command's own words. Daniel
 * read that opening line alone as "did the acks go through?" (2026-12-26), so where the command
 * answered in a sentence ("Acked 24 item(s): …") the note shows that. A command that answers in
 * JSON, or says nothing, keeps the opening line.
 */
export function answerLine(text) {
  const lines = String(text ?? '').split('\n').map((part) => part.trim()).filter(Boolean);
  const opening = lines[0] ?? '';
  if (!/^(Ran|Failed) `orchestrator /.test(opening)) return opening;
  const said = lines[1] ?? '';
  const isSentence = said && !/^[{[\]}"]/.test(said) && said !== '(no output)' && said !== 'stderr:';
  if (!isSentence) return opening;
  const words = clip(said, 110);
  return opening.startsWith('Failed') ? `Failed: ${words}` : words;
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
