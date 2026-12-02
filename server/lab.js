// A client's lab page (2026-11-24): the address where pieces of their site are tried out before
// they go on the preview (answers.labUrl, built from the client repo's lab/). The build publishes
// its tests as tests.json beside the landing page; Daniel's lab card on /admin lists them and keeps
// his overrides in lab_tests (migration 0025): whether a test is listed, and which label it wears.
// The landing page asks /api/lab for them on load, so a change shows without a rebuild.
//
// The labels are a library (migration 0026, 2026-12-01), shared by every client's lab: the words
// the client reads and a colour, which Daniel adds to, renames, recolours, reorders and deletes
// from the card. A test's status is a label's id.

const FOLDER = /^[a-z0-9][a-z0-9-]{0,60}$/;
/** A label's id: the same shape as a folder, so it is safe in a class name and a URL. */
const LABEL_ID = FOLDER;
export const TONES = ['green', 'gold', 'blue', 'grey'];
const MAX_LABEL_TEXT = 40;

/** The two labels the lab began with: the library before migration 0026, and a build's default. */
export const FIRST_LABELS = [
  { id: 'rough', text: 'Rough, still changing', tone: 'gold', sort: 10 },
  { id: 'ready', text: 'Ready for your eyes', tone: 'green', sort: 30 },
];

/** The library, in order. Before migration 0026 there is no table: the first two, and `missing`. */
export async function loadLabels(env) {
  try {
    const { results } = await env.INTAKE.prepare('SELECT id, text, tone, sort FROM lab_labels ORDER BY sort, text').all();
    return { labels: results };
  } catch (e) {
    if (/no such table/i.test(e.message)) return { labels: FIRST_LABELS, missing: true };
    throw e;
  }
}

/** A label as sent from the card: words and a colour, both checked; `partial` for a change. */
export function checkLabel(body, { partial = false } = {}) {
  const out = {};
  if (body?.text !== undefined || !partial) {
    const text = String(body?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return { error: 'A label needs its words.' };
    if (text.length > MAX_LABEL_TEXT) return { error: `A label is at most ${MAX_LABEL_TEXT} characters.` };
    out.text = text;
  }
  if (body?.tone !== undefined || !partial) {
    if (!TONES.includes(body?.tone)) return { error: `The colour is one of ${TONES.join(', ')}.` };
    out.tone = body.tone;
  }
  if (body?.sort !== undefined) {
    if (!Number.isInteger(body.sort) || body.sort < 0 || body.sort > 100000) return { error: 'The order is a whole number.' };
    out.sort = body.sort;
  }
  if (partial && Object.keys(out).length === 0) return { error: 'Nothing to change.' };
  return out;
}

/** An id for a new label, from its words ("Ready for feedback" → "ready-for-feedback"), unique. */
export function labelIdFor(text, taken) {
  const base = String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'label';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return LABEL_ID.test(id) ? id : `label-${Date.now().toString(36)}`;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The lab's host, from the address on the project ("https://lab.x.pages.dev/" → "lab.x.pages.dev"). */
export function labHost(url) {
  try { return new URL(/^https?:\/\//.test(String(url)) ? url : `https://${url}`).host.toLowerCase(); } catch { return null; }
}

/** The build's list, checked: anything that isn't a test with a folder and a name is left out. */
export function cleanManifest(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((t) => t && FOLDER.test(t.folder) && typeof t.name === 'string').map((t) => ({
    folder: t.folder,
    name: t.name.slice(0, 120),
    // Any label's id; the build's own default when it names none sensibly.
    status: typeof t.status === 'string' && LABEL_ID.test(t.status) ? t.status : 'rough',
    updated: DAY.test(t.updated) ? t.updated : null,
    shown: t.shown !== false,
  }));
}

/** The build's tests.json, from the lab itself; { error } when it can't be read. */
export async function readManifest(labUrl) {
  const host = labHost(labUrl);
  if (!host) return { error: 'The lab link isn’t a web address.' };
  try {
    const r = await fetch(`https://${host}/tests.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000), cf: { cacheTtl: 0 } });
    if (r.status === 404) return { error: 'The lab doesn’t publish its list yet (tests.json). It needs a rebuild with the newer lab/build.mjs.' };
    if (!r.ok) return { error: `The lab answered ${r.status}.` };
    return { tests: cleanManifest(await r.json()) };
  } catch (e) {
    return { error: `Couldn’t reach the lab: ${e.message}` };
  }
}

/** Daniel's overrides, by folder. Before migration 0025 there are none (`missing`). */
export async function loadOverrides(env, projectId) {
  try {
    const { results } = await env.INTAKE.prepare('SELECT folder, shown, status, updated FROM lab_tests WHERE project_id = ?').bind(projectId).all();
    return { byFolder: Object.fromEntries(results.map((r) => [r.folder, r])) };
  } catch (e) {
    if (/no such table/i.test(e.message)) return { byFolder: {}, missing: true };
    throw e;
  }
}

/**
 * A test as it stands: the build's, with Daniel's changes on top (`changed` when he has any). A
 * status naming a label that has since been deleted gives way to the build's, and a build's label
 * the library doesn't have reads as "rough" (or, with that deleted too, the first label left).
 */
export function mergeTest(test, o, labelIds) {
  // The build's label, when the library has it; otherwise "rough", or the first label left.
  const fallback = labelIds.has('rough') ? 'rough' : ([...labelIds][0] ?? test.status);
  const built = labelIds.has(test.status) ? test.status : fallback;
  if (!o) return { ...test, status: built, changed: false };
  return {
    ...test,
    shown: o.shown == null ? test.shown : o.shown === 1,
    status: o.status && labelIds.has(o.status) ? o.status : built,
    updated: o.updated || test.updated,
    changed: o.shown != null || !!o.status,
  };
}

/** A change from the card: one folder, a shown flag and/or a status (a label in the library). */
export function checkLabChange(body, labelIds) {
  const folder = String(body?.folder ?? '');
  if (!FOLDER.test(folder)) return { error: 'Which test? Send its folder.' };
  const change = { folder };
  if (body.shown !== undefined) {
    if (typeof body.shown !== 'boolean') return { error: 'shown is true or false.' };
    change.shown = body.shown;
  }
  if (body.status !== undefined) {
    if (!labelIds.has(body.status)) return { error: 'That label isn’t in the library.' };
    change.status = body.status;
  }
  if (body.reset === true) change.reset = true;
  if (change.shown === undefined && !change.status && !change.reset) return { error: 'Nothing to change.' };
  return change;
}

/** Today in Lititz, as the lab writes its dates. */
export const labToday = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
