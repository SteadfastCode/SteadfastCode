// A client's lab page (2026-11-24): the address where pieces of their site are tried out before
// they go on the preview (answers.labUrl, built from the client repo's lab/). The build publishes
// its tests as tests.json beside the landing page; Daniel's lab card on /admin lists them and keeps
// his overrides in lab_tests (migration 0025): whether a test is listed, and which label it wears.
// The landing page asks /api/lab for them on load, so a change shows without a rebuild.
//
// The labels are a library (migration 0026, 2026-12-01), shared by every client's lab: the words
// the client reads and a colour, which Daniel adds to, renames, recolours, reorders and deletes
// from the card. A test wears any number of them, like tags (migration 0027): `labels`, a list of
// label ids. The single `status` a test had before is read as a list of one.

const FOLDER = /^[a-z0-9][a-z0-9-]{0,60}$/;
/** A label's id: the same shape as a folder, so it is safe in a class name and a URL. */
const LABEL_ID = FOLDER;
export const TONES = ['green', 'gold', 'blue', 'grey'];
const MAX_LABEL_TEXT = 40;
/** More than this on one test stops being a label and starts being noise. */
export const MAX_LABELS_ON_A_TEST = 6;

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
    // The build's labels: a list, or the one status older builds give. Ids only; which of them the
    // library has is mergeTest's question.
    labels: buildLabels(t),
    updated: DAY.test(t.updated) ? t.updated : null,
    shown: t.shown !== false,
  }));
}

/** A build's labels for one test: its `labels` list, else its single `status`, else rough. */
function buildLabels(t) {
  const listed = Array.isArray(t.labels) ? t.labels.filter((id) => typeof id === 'string' && LABEL_ID.test(id)) : null;
  if (listed && listed.length) return [...new Set(listed)].slice(0, MAX_LABELS_ON_A_TEST);
  if (typeof t.status === 'string' && LABEL_ID.test(t.status)) return [t.status];
  return ['rough'];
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

/**
 * Daniel's overrides, by folder, each with `labels` as a list (or null: not set). Before migration
 * 0025 there are none (`missing`); before 0027 there is no labels column (`labelsMissing`), and
 * each row's status is its one label.
 */
export async function loadOverrides(env, projectId) {
  const read = (columns) => env.INTAKE.prepare(`SELECT ${columns} FROM lab_tests WHERE project_id = ?`).bind(projectId).all();
  let results;
  let labelsMissing = false;
  try {
    ({ results } = await read('folder, shown, status, labels, updated'));
  } catch (e) {
    if (/no such table/i.test(e.message)) return { byFolder: {}, missing: true, labelsMissing: true };
    if (!/no such column/i.test(e.message)) throw e;
    labelsMissing = true;
    ({ results } = await read('folder, shown, status, updated'));
  }
  const byFolder = {};
  for (const row of results) byFolder[row.folder] = { ...row, labels: overrideLabels(row) };
  return { byFolder, labelsMissing };
}

/** A row's labels: its list when set, else its old single status, else null (the build's). */
function overrideLabels(row) {
  if (typeof row.labels === 'string') {
    try {
      const list = JSON.parse(row.labels);
      if (Array.isArray(list)) return list.filter((id) => typeof id === 'string' && LABEL_ID.test(id));
    } catch {
      /* unreadable: treated as not set */
    }
  }
  return row.status ? [row.status] : null;
}

/** Labels in the library's order, keeping only the ones the library has. */
export function inLibraryOrder(ids, library) {
  const wanted = new Set(ids);
  return library.filter((l) => wanted.has(l.id)).map((l) => l.id);
}

/**
 * A test as it stands: the build's, with Daniel's changes on top (`changed` when he has any), its
 * labels in the library's order. Labels since deleted from the library drop off; when none of his
 * are left the build's show, and a build whose labels the library has none of reads as "rough"
 * (or, with that deleted too, the first label). His own choice of no labels at all stands.
 */
export function mergeTest(test, o, library) {
  const fallback = library.some((l) => l.id === 'rough') ? ['rough'] : library.slice(0, 1).map((l) => l.id);
  const fromBuild = inLibraryOrder(test.labels ?? [], library);
  const built = fromBuild.length ? fromBuild : fallback;
  if (!o) return { ...test, labels: built, changed: false };
  const chosen = o.labels == null ? null : inLibraryOrder(o.labels, library);
  // An empty choice he made stands; one emptied by deletions from the library goes back to the build's.
  const keepBuild = chosen === null || (chosen.length === 0 && o.labels.length > 0);
  return {
    ...test,
    shown: o.shown == null ? test.shown : o.shown === 1,
    labels: keepBuild ? built : chosen,
    updated: o.updated || test.updated,
    changed: o.shown != null || o.labels != null,
  };
}

/** A change from the card: one folder, a shown flag and/or its labels (ids in the library). */
export function checkLabChange(body, labelIds) {
  const folder = String(body?.folder ?? '');
  if (!FOLDER.test(folder)) return { error: 'Which test? Send its folder.' };
  const change = { folder };
  if (body.shown !== undefined) {
    if (typeof body.shown !== 'boolean') return { error: 'shown is true or false.' };
    change.shown = body.shown;
  }
  // `status` is the one-label form an older card sends; it means a list of one.
  const sent = body.labels !== undefined ? body.labels : body.status !== undefined ? [body.status] : undefined;
  if (sent !== undefined) {
    if (!Array.isArray(sent)) return { error: 'labels is a list.' };
    const labels = [...new Set(sent)];
    if (labels.some((id) => !labelIds.has(id))) return { error: 'That label isn’t in the library.' };
    if (labels.length > MAX_LABELS_ON_A_TEST) return { error: `At most ${MAX_LABELS_ON_A_TEST} labels on one test.` };
    change.labels = labels;
  }
  if (body.reset === true) change.reset = true;
  if (change.shown === undefined && !change.labels && !change.reset) return { error: 'Nothing to change.' };
  return change;
}

/** Today in Lititz, as the lab writes its dates. */
export const labToday = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
