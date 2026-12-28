// Shared documents (2026-12-23, migration 0034): pages of Markdown on a project that Daniel and the
// client's people both read, edit and tick off. The first is a store's setup checklist, where each
// task is somebody's; any plan or set of notes the two sides share fits the same way.
//
// A document starts as a draft only Daniel sees, until he shares it. After that either side may
// edit the words or tick a line. Only Daniel adds, renames, shares or removes one, or puts an
// earlier version back. Since 2026-12-28 he can share one as fill-in only (migration 0036,
// client_edits = 0): the client's people tick its boxes and answer its questions, and its words
// are his alone.
//
// Every change names the version it was made to. A tick finds its line again if the document has
// moved on; an edit to words somebody else has changed since is refused, and the page asks which to
// keep. The words an edit replaces are kept in project_doc_versions.
//
// A question line (`?? …`, public/intake/markdown.js) is answered in a box on the page; the answer
// is written into the body under it, finding its question again the way a tick finds its line. An
// answer that replaces earlier words keeps them as a version, like an edit.

import { tasksIn, tickTask, questionsIn, answerQuestion } from '../public/intake/markdown.js';
import { logEdit, logEvent } from './view.js';
import { notifyDaniel, projectUrl } from './notify.js';

export const MAX_TITLE = 120;
/** Characters. About thirty printed pages: past that it's a file, not a page to work through together. */
export const MAX_BODY = 60_000;
export const MAX_DOCUMENTS = 50;
/** Earlier versions listed for Daniel. Older ones stay in the table. */
const VERSIONS_LISTED = 20;
/** Someone ticking down a list is one notification to Daniel, not thirty. */
const QUIET_MS = 60 * 60_000;

/** Said when the tables aren't there yet (the migration hasn't been run). */
export const NOT_READY = 'Documents aren’t ready yet: migration 0034_project_docs.sql hasn’t been run on the database.';
const CHANGED = 'Someone else changed this document while you had it open.';
export const FILL_IN_ONLY = 'This page is for ticking off and answering. Ask Daniel if its words need to change.';
const MODE_NOT_READY = 'Fill-in-only sharing isn’t ready yet: migration 0036_doc_fill_in.sql hasn’t been run on the database.';

const refuse = (error, status = 400) => ({ error, status });

export function cleanTitle(value) {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!title) return { error: 'Give the document a name.' };
  if (title.length > MAX_TITLE) return { error: `Keep the name under ${MAX_TITLE} characters.` };
  return { title };
}

export function cleanBody(value) {
  if (typeof value !== 'string') return { error: 'A document is text.' };
  const body = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trimEnd();
  if (body.length > MAX_BODY) return { error: `That’s too long for one document. Keep it under ${MAX_BODY.toLocaleString('en-US')} characters, or split it in two.` };
  return { body };
}

const count = (body) => {
  const tasks = tasksIn(body);
  return { tasks: tasks.length, done: tasks.filter((task) => task.done).length };
};

const shape = (row) => ({
  id: row.id,
  title: row.title,
  version: row.version,
  tasks: row.tasks,
  tasksDone: row.tasks_done,
  shared: !!row.shared_at,
  // Missing before migration 0036, which is the old way: they could edit.
  clientEdits: row.client_edits !== 0,
  // Questions nobody has answered yet, for the orange badge (2026-12-28). Counted from the words,
  // since an answer is just lines in the body.
  questionsOpen: questionsIn(row.body ?? '').filter((question) => !question.answer.trim()).length,
  updatedAt: row.updated_at,
  updatedBy: row.updated_by,
});

/** A project's documents without their bodies, oldest first; the client's list leaves out drafts. Empty until the table exists. */
export async function listDocuments(env, projectId, side) {
  const drafts = side === 'daniel' ? '' : ' AND shared_at IS NOT NULL';
  try {
    const list = (columns) => env.INTAKE.prepare(`SELECT ${columns} FROM project_docs WHERE project_id = ? AND deleted_at IS NULL${drafts} ORDER BY created_at LIMIT ${MAX_DOCUMENTS}`).bind(projectId).all();
    // The body comes too, only so its open questions can be counted; the list doesn't send it.
    const columns = 'id, title, body, version, tasks, tasks_done, shared_at, updated_at, updated_by';
    let found;
    try {
      found = await list(`${columns}, client_edits`);
    } catch (error) {
      // Before migration 0036 there's no client_edits, and every document is the old, editable kind.
      if (!/no such column/i.test(error.message)) throw error;
      found = await list(columns);
    }
    return found.results.map(shape);
  } catch (error) {
    if (/no such table/i.test(error.message)) return [];
    throw error;
  }
}

/** One document this side may see, or null. */
async function findRow(env, projectId, documentId, side) {
  const row = await env.INTAKE.prepare('SELECT * FROM project_docs WHERE id = ? AND project_id = ? AND deleted_at IS NULL').bind(documentId, projectId).first();
  return row && (side === 'daniel' || row.shared_at) ? row : null;
}

/** One document with its body, and for Daniel the versions he can put back. Null when this side can't see it. */
export async function readDocument(env, projectId, documentId, side) {
  const row = await findRow(env, projectId, documentId, side);
  if (!row) return null;
  const document = { ...shape(row), body: row.body };
  if (side !== 'daniel') return { document };
  const { results } = await env.INTAKE.prepare(`SELECT version, updated_at, updated_by FROM project_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT ${VERSIONS_LISTED}`).bind(row.id).all();
  return { document, versions: results.map((old) => ({ version: old.version, at: old.updated_at, by: old.updated_by })) };
}

/** Daniel starts a document, as a draft. Returns { id } or { error, status }. */
export async function addDocument(env, projectId, input) {
  const { title, error: badTitle } = cleanTitle(input?.title);
  if (badTitle) return refuse(badTitle);
  const { body, error: badBody } = cleanBody(input?.body ?? '');
  if (badBody) return refuse(badBody);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const { tasks, done } = count(body);
  try {
    const { n } = await env.INTAKE.prepare('SELECT COUNT(*) AS n FROM project_docs WHERE project_id = ? AND deleted_at IS NULL').bind(projectId).first();
    if (n >= MAX_DOCUMENTS) return refuse(`A project can have up to ${MAX_DOCUMENTS} documents.`);
    await env.INTAKE.prepare('INSERT INTO project_docs (id, project_id, title, body, tasks, tasks_done, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, projectId, title, body, tasks, done, now, now, 'Daniel').run();
  } catch (error) {
    if (/no such table/i.test(error.message)) return refuse(NOT_READY, 503);
    throw error;
  }
  return { id };
}

/** Writes new words over the version the writer had. False when somebody else got there first. */
async function saveWords(env, row, { title, body }, who) {
  const { tasks, done } = count(body);
  const [, written] = await env.INTAKE.batch([
    env.INTAKE.prepare('INSERT INTO project_doc_versions (doc_id, version, title, body, updated_at, updated_by) SELECT id, version, title, body, updated_at, updated_by FROM project_docs WHERE id = ? AND version = ?').bind(row.id, row.version),
    env.INTAKE.prepare('UPDATE project_docs SET title = ?, body = ?, tasks = ?, tasks_done = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?')
      .bind(title, body, tasks, done, new Date().toISOString(), who, row.id, row.version),
  ]);
  return written.meta.changes > 0;
}

/**
 * One line's change (a tick or an answer), tried again on the newest copy when another change
 * lands in between. `apply` gives the new body or null when its line is gone; `keepOld` says
 * whether the words it replaces are kept as a version.
 */
async function saveLineChange(env, projectId, row, { apply, keepOld = () => false }, side, who) {
  let current = row;
  for (let attempt = 0; attempt < 4 && current; attempt++) {
    const body = apply(current.body);
    if (body === null) return refuse('That line has changed. Here’s the newest version.', 409);
    if (body === current.body) return { row: current, changed: false };
    if (body.length > MAX_BODY) return refuse(`That would make the document too long. Keep it under ${MAX_BODY.toLocaleString('en-US')} characters.`);
    const update = env.INTAKE.prepare('UPDATE project_docs SET body = ?, tasks_done = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?')
      .bind(body, count(body).done, new Date().toISOString(), who, current.id, current.version);
    let written;
    if (keepOld(current.body)) {
      const keep = env.INTAKE.prepare('INSERT INTO project_doc_versions (doc_id, version, title, body, updated_at, updated_by) SELECT id, version, title, body, updated_at, updated_by FROM project_docs WHERE id = ? AND version = ?').bind(current.id, current.version);
      [, written] = await env.INTAKE.batch([keep, update]);
    } else {
      written = await update.run();
    }
    if (written.meta.changes) return { row: current, changed: true };
    current = await findRow(env, projectId, row.id, side);
  }
  return refuse(CHANGED, 409);
}

function saveTick(env, projectId, row, tick, side, who) {
  const wanted = { index: Number(tick.index), text: String(tick.text ?? ''), done: tick.done === true };
  return saveLineChange(env, projectId, row, { apply: (body) => tickTask(body, wanted) }, side, who);
}

function saveAnswer(env, projectId, row, answer, side, who) {
  const wanted = { index: Number(answer.index), text: String(answer.text ?? ''), answer: String(answer.answer ?? '').replace(/\u0000/g, '') };
  // Earlier words are kept when an answer replaces them; a first answer to a blank box isn't.
  const keepOld = (body) => {
    const questions = questionsIn(body);
    const asked = questions[wanted.index]?.text === wanted.text ? questions[wanted.index] : questions.find((one) => one.text === wanted.text);
    return !!asked?.answer.trim();
  };
  return saveLineChange(env, projectId, row, { apply: (body) => answerQuestion(body, wanted), keepOld }, side, who);
}

/** Tells Daniel a client changed a document: the first change, then quiet about that one for an hour. */
async function tellDaniel(env, project, title, who) {
  const business = JSON.parse(project.answers).businessName || 'A client';
  // Cut to what the notifications table keeps, so the look-up below matches what was stored.
  const heading = `${business}: “${title}” changed`.slice(0, 120);
  const recent = await env.INTAKE.prepare("SELECT id FROM notifications WHERE kind = 'document' AND title = ? AND url = ? AND at > ? LIMIT 1")
    .bind(heading, projectUrl(project.id), new Date(Date.now() - QUIET_MS).toISOString()).first().catch(() => null);
  if (recent) return;
  await notifyDaniel(env, { kind: 'document', title: heading, body: `${who} is working on it. More changes in the next hour won’t send another notification.`, url: projectUrl(project.id) });
}

/**
 * One change from either side. `side` is 'daniel' or 'client', and `who` the name it's signed with.
 *   { tick: { index, text, done } }   tick or untick a line
 *   { answer: { index, text, answer } }   write the answer under a question line
 *   { body, version }                 new words, over the version they were written on
 *   { title } with those, { shared: true | false }, { restore: version }   Daniel's only
 * Returns the document as readDocument does, or { error, status }.
 */
export async function changeDocument(env, project, documentId, input, { side, who }) {
  const row = await findRow(env, project.id, documentId, side);
  if (!row) return refuse('That document isn’t on this project.', 404);
  const daniel = side === 'daniel';
  let changed = true;

  if (input?.tick && typeof input.tick === 'object') {
    const ticked = await saveTick(env, project.id, row, input.tick, side, who);
    if (ticked.error) return ticked;
    changed = ticked.changed;
  } else if (input?.answer && typeof input.answer === 'object') {
    const answered = await saveAnswer(env, project.id, row, input.answer, side, who);
    if (answered.error) return answered;
    changed = answered.changed;
  } else if (daniel && (typeof input?.shared === 'boolean' || typeof input?.clientEdits === 'boolean')) {
    // Sharing and the mode it's shared in can come together, so the client never sees it open
    // for a moment before it turns fill-in only.
    if (typeof input.clientEdits === 'boolean') {
      try {
        await env.INTAKE.prepare('UPDATE project_docs SET client_edits = ? WHERE id = ?').bind(input.clientEdits ? 1 : 0, row.id).run();
      } catch (error) {
        if (/no such column/i.test(error.message)) return refuse(MODE_NOT_READY, 503);
        throw error;
      }
    }
    if (typeof input.shared === 'boolean') {
      await env.INTAKE.prepare('UPDATE project_docs SET shared_at = ? WHERE id = ?').bind(input.shared ? row.shared_at ?? new Date().toISOString() : null, row.id).run();
      if (input.shared && !row.shared_at) await logEvent(env, project.id, 'daniel', `Daniel shared “${row.title}”`).catch(() => {});
    }
    changed = false;
  } else if (daniel && input?.restore !== undefined) {
    const old = await env.INTAKE.prepare('SELECT title, body FROM project_doc_versions WHERE doc_id = ? AND version = ?').bind(row.id, Number(input.restore)).first();
    if (!old) return refuse('That version isn’t kept.', 404);
    if (!(await saveWords(env, row, old, who))) return refuse(CHANGED, 409);
  } else if (input?.body !== undefined) {
    if (!daniel && row.client_edits === 0) return refuse(FILL_IN_ONLY, 403);
    const { body, error: badBody } = cleanBody(input.body);
    if (badBody) return refuse(badBody);
    const { title, error: badTitle } = daniel && input.title !== undefined ? cleanTitle(input.title) : row;
    if (badTitle) return refuse(badTitle);
    if (Number(input.version) !== row.version) return refuse(CHANGED, 409);
    changed = body !== row.body || title !== row.title;
    if (changed && !(await saveWords(env, row, { title, body }, who))) return refuse(CHANGED, 409);
  } else {
    return refuse('Nothing to change.');
  }

  const now = await readDocument(env, project.id, documentId, side);
  // The client sees the activity list, so a draft stays out of it.
  if (changed && row.shared_at) {
    await logEdit(env, project.id, side, who, [`“${now.document.title}”`]).catch(() => {});
    if (!daniel) await tellDaniel(env, project, now.document.title, who);
  }
  return now;
}

/** Daniel takes a document off the project. The row stays in the database, marked removed. */
export async function removeDocument(env, projectId, documentId) {
  const gone = await env.INTAKE.prepare('UPDATE project_docs SET deleted_at = ? WHERE id = ? AND project_id = ? AND deleted_at IS NULL').bind(new Date().toISOString(), documentId, projectId).run();
  return gone.meta.changes > 0;
}
