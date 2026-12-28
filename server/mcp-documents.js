// The shared-documents half of the MCP endpoint (2026-12-28): a chat session can read and edit the
// documents on a project, the setup checklists and plans Daniel and a client's people work through
// together (server/documents.js). Daniel asked for it from the Deliverance project, so a session
// helping with a client's build can fill in its checklist instead of handing Daniel the text.
//
// Six tools, two of them reads. Every write goes through changeDocument and addDocument, the same
// functions the project page's own routes call, so a change made here is versioned, kept and
// shown to the client exactly like one made on the page. What stays on the page on purpose:
// sharing a draft with the client, removing a document and putting an old version back. Sharing
// is the moment a client first sees the words, and that is Daniel's to decide while looking.
//
// The document text itself is the client's and lives only in the database; nothing here writes it
// anywhere else.

import { readDocument, addDocument, changeDocument, MAX_BODY } from './documents.js';
import { tasksIn, questionsIn } from '../public/intake/markdown.js';
import { READ, WRITE, toolText, toolProblem } from './mcp.js';

/** How a change made here is signed, on the page's "updated by" and in the client's activity list. */
export const WHO = 'Daniel (through Claude)';
const SIDE = 'daniel';
const LIST_MAX = 200;

const projectRow = (env, id) => env.INTAKE.prepare('SELECT id, answers, status FROM projects WHERE id = ?').bind(String(id)).first();

const businessOf = (row) => {
  try {
    return JSON.parse(row.answers || '{}').businessName || null;
  } catch {
    return null;
  }
};

/** Every document's line, without bodies. Before migration 0036 there is no client_edits column. */
async function allDocuments(env) {
  const columns = 'id, project_id, title, version, tasks, tasks_done, shared_at, updated_at, updated_by';
  const list = (wanted) => env.INTAKE.prepare(`SELECT ${wanted} FROM project_docs WHERE deleted_at IS NULL ORDER BY created_at LIMIT ${LIST_MAX * 5}`).all();
  try {
    return (await list(`${columns}, client_edits`)).results;
  } catch (error) {
    if (!/no such column/i.test(error.message)) throw error;
    return (await list(columns)).results;
  }
}

/** A document's line without the body: what a list needs to pick one. */
const listed = (row) => ({
  id: row.id,
  title: row.title,
  version: row.version,
  tasks: row.tasks,
  tasksDone: row.tasks_done,
  shared: !!row.shared_at,
  clientEdits: row.client_edits !== 0,
  updatedAt: row.updated_at,
  updatedBy: row.updated_by,
});

/**
 * One document as a tool sends it: the body, and its checklist lines and questions numbered the
 * way the tick and answer tools take them, so a session never has to count lines itself.
 */
export function documentView(projectId, found) {
  const { document, versions } = found;
  return {
    projectId,
    ...document,
    tasks: tasksIn(document.body).map((task, index) => ({ index, text: task.text, done: task.done })),
    questions: questionsIn(document.body).map((question, index) => ({
      index,
      text: question.text,
      kind: question.kind,
      ...(question.options.length ? { options: question.options } : {}),
      answer: question.answer,
    })),
    ...(versions ? { earlierVersions: versions } : {}),
  };
}

/** Every exact edit applied in turn; each old text must be there exactly once. */
export function applyEdits(body, edits) {
  let text = body;
  for (const [n, edit] of edits.entries()) {
    const oldText = String(edit?.oldText ?? '');
    const newText = String(edit?.newText ?? '');
    if (!oldText) return { problem: `Edit ${n + 1} has no oldText.` };
    const first = text.indexOf(oldText);
    if (first === -1) return { problem: `Edit ${n + 1}: the oldText isn't in the document. Read it again with steadfast_get_document; it may have changed.` };
    if (text.indexOf(oldText, first + 1) !== -1) return { problem: `Edit ${n + 1}: the oldText is in the document more than once. Include more of the words around it.` };
    text = text.slice(0, first) + newText + text.slice(first + oldText.length);
  }
  return { body: text };
}

/** A refusal from server/documents.js, said so a session knows what to do next. */
const refused = (result) => toolProblem(result.status === 409 ? `${result.error} Read it again with steadfast_get_document and redo the change on the newest version.` : result.error);

/** The document after a change, or the refusal. */
async function afterChange(env, projectId, documentId, input) {
  const project = await projectRow(env, projectId);
  if (!project) return toolProblem(`No project with id ${projectId}.`);
  const result = await changeDocument(env, project, String(documentId), input, { side: SIDE, who: WHO });
  if (result.error) return refused(result);
  return toolText({ document: documentView(project.id, result) });
}

const ids = {
  projectId: { type: 'string', description: 'The project id, from steadfast_list_documents.' },
  documentId: { type: 'string', description: 'The document id, from steadfast_list_documents.' },
};

export const documentTools = [
  {
    name: 'steadfast_list_documents',
    title: 'List shared documents',
    grant: READ,
    idempotent: true,
    description:
      'The client projects and the shared documents on each: setup checklists, plans and notes that Daniel and the client\'s people both read and tick off. ' +
      'Every project is listed, with or without documents, so a new document can be started on the right one. Bodies are left out; steadfast_get_document has the words.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Only projects whose id or business name contains this, e.g. "Deliverance".' },
      },
      additionalProperties: false,
    },
    async run(env, args) {
      const { results: projects } = await env.INTAKE.prepare(`SELECT id, answers, status FROM projects ORDER BY updated_at DESC LIMIT ${LIST_MAX}`).all();
      let documents = [];
      try {
        documents = await allDocuments(env);
      } catch (error) {
        if (!/no such table/i.test(error.message)) throw error;
      }
      const wanted = String(args.project ?? '').trim().toLowerCase();
      const out = projects
        .map((row) => ({ id: row.id, business: businessOf(row), status: row.status, documents: documents.filter((doc) => doc.project_id === row.id).map(listed) }))
        .filter((project) => !wanted || project.id.toLowerCase().includes(wanted) || String(project.business ?? '').toLowerCase().includes(wanted));
      return toolText({ projects: out });
    },
  },
  {
    name: 'steadfast_get_document',
    title: 'Read a shared document',
    grant: READ,
    idempotent: true,
    description:
      'One shared document in full: its Markdown body, its version (an edit names it), whether the client can see it yet, its checklist lines and its questions, ' +
      'each with the index the tick and answer tools take, and the earlier versions that are kept. ' +
      'Questions are lines starting "?? " or "??? " (also inside a list, like "1. ?? Which colors?"); their answers are the lines under them starting ">> ". ' +
      'Each question has a kind: short (one line), long (a bigger box), many (tick all that apply, written "?? Which days? [Mon, Tue]") or one (pick one, written "?? Ship abroad? (Yes, No)"), with its options. ' +
      'clientEdits false means the client can tick and answer but not change the words.',
    inputSchema: {
      type: 'object',
      properties: ids,
      required: ['projectId', 'documentId'],
      additionalProperties: false,
    },
    async run(env, args) {
      const found = await readDocument(env, String(args.projectId), String(args.documentId), SIDE);
      if (!found) return toolProblem('That document isn\'t on this project.');
      return toolText({ document: documentView(String(args.projectId), found) });
    },
  },
  {
    name: 'steadfast_add_document',
    title: 'Start a shared document',
    grant: WRITE,
    description:
      'Start a document on a project, in Markdown. It begins as a draft only Daniel sees; sharing it with the client is his button on the project page. ' +
      'Checklist lines are "- [ ] …". A question for the client is "?? Short answer?", "??? Longer answer?", "?? Tick all that apply? [A, B, C]" or "?? Pick one? (Yes, No)".',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: ids.projectId,
        title: { type: 'string', description: 'The document\'s name, under 120 characters.' },
        body: { type: 'string', description: `The Markdown, under ${MAX_BODY.toLocaleString('en-US')} characters. May be empty.` },
      },
      required: ['projectId', 'title'],
      additionalProperties: false,
    },
    async run(env, args) {
      const project = await projectRow(env, args.projectId);
      if (!project) return toolProblem(`No project with id ${args.projectId}.`);
      const added = await addDocument(env, project.id, { title: args.title, body: args.body ?? '' });
      if (added.error) return toolProblem(added.error);
      // The row was written by addDocument as Daniel; it is a draft, so nobody else sees the name.
      const found = await readDocument(env, project.id, added.id, SIDE);
      return toolText({ added: documentView(project.id, found), note: 'It is a draft. Daniel shares it from the project page when it is ready.' });
    },
  },
  {
    name: 'steadfast_edit_document',
    title: 'Edit a shared document',
    grant: WRITE,
    description:
      'Change a document\'s words. Either give edits, each an exact oldText found once in the document and the newText to put in its place, ' +
      'or give the whole new body with the version it was written on. A body written on an older version is refused rather than overwriting someone else\'s change. ' +
      'The words replaced are kept as an earlier version, and once the document is shared the client sees that it changed.',
    inputSchema: {
      type: 'object',
      properties: {
        ...ids,
        edits: {
          type: 'array',
          description: 'Exact replacements, applied in order.',
          items: {
            type: 'object',
            properties: {
              oldText: { type: 'string', description: 'Words in the document now, exactly, found once.' },
              newText: { type: 'string', description: 'What goes in their place; "" deletes them.' },
            },
            required: ['oldText', 'newText'],
            additionalProperties: false,
          },
        },
        body: { type: 'string', description: 'The whole new Markdown body, instead of edits.' },
        version: { type: 'integer', description: 'The version the body was written on, from steadfast_get_document. Needed with body.' },
        title: { type: 'string', description: 'A new name for the document.' },
      },
      required: ['projectId', 'documentId'],
      additionalProperties: false,
    },
    async run(env, args) {
      const hasEdits = Array.isArray(args.edits) && args.edits.length > 0;
      const hasBody = typeof args.body === 'string';
      if (hasEdits && hasBody) return toolProblem('Give edits or a body, not both.');
      const found = await readDocument(env, String(args.projectId), String(args.documentId), SIDE);
      if (!found) return toolProblem('That document isn\'t on this project.');
      const current = found.document;
      let body = current.body;
      let version = current.version;
      if (hasEdits) {
        const edited = applyEdits(current.body, args.edits);
        if (edited.problem) return toolProblem(edited.problem);
        body = edited.body;
      } else if (hasBody) {
        if (!Number.isInteger(args.version)) return toolProblem('A whole body needs the version it was written on. Read the document with steadfast_get_document first.');
        body = args.body;
        version = args.version;
      } else if (args.title === undefined) {
        return toolProblem('Give edits, a body or a title.');
      }
      const input = { body, version };
      if (args.title !== undefined) input.title = args.title;
      return afterChange(env, args.projectId, args.documentId, input);
    },
  },
  {
    name: 'steadfast_tick_document_task',
    title: 'Tick a checklist line',
    grant: WRITE,
    idempotent: true,
    description:
      'Tick or untick one checklist line of a document. index and text are the line as steadfast_get_document gave them; if the document has moved on, ' +
      'the line is found again by its text, and refused if it is gone or two lines read the same.',
    inputSchema: {
      type: 'object',
      properties: {
        ...ids,
        index: { type: 'integer', minimum: 0, description: 'The line\'s index in tasks.' },
        text: { type: 'string', description: 'The line\'s text, exactly as given.' },
        done: { type: 'boolean', description: 'true ticks it, false unticks it.' },
      },
      required: ['projectId', 'documentId', 'index', 'text', 'done'],
      additionalProperties: false,
    },
    async run(env, args) {
      return afterChange(env, args.projectId, args.documentId, { tick: { index: args.index, text: args.text, done: args.done === true } });
    },
  },
  {
    name: 'steadfast_answer_document_question',
    title: 'Answer a question in a document',
    grant: WRITE,
    idempotent: true,
    description:
      'Write the answer under one question line of a document, replacing any answer already there (the earlier words are kept as a version). ' +
      'index and text are the question as steadfast_get_document gave them. An empty answer clears it. ' +
      'A question of kind many (checkboxes) or one (pick one) is answered with its options, exactly as listed, one a line.',
    inputSchema: {
      type: 'object',
      properties: {
        ...ids,
        index: { type: 'integer', minimum: 0, description: 'The question\'s index in questions.' },
        text: { type: 'string', description: 'The question\'s text, exactly as given.' },
        answer: { type: 'string', description: 'The answer; several lines are fine.' },
      },
      required: ['projectId', 'documentId', 'index', 'text', 'answer'],
      additionalProperties: false,
    },
    async run(env, args) {
      // A choice question's answer has to be its options, or the page couldn't show it ticked.
      const found = await readDocument(env, String(args.projectId), String(args.documentId), SIDE);
      const question = found ? questionsIn(found.document.body).find((one, index) => index === args.index && one.text === args.text) : null;
      if (question?.options.length) {
        const chosen = String(args.answer ?? '').split('\n').map((one) => one.trim()).filter(Boolean);
        const strangers = chosen.filter((one) => !question.options.includes(one));
        if (strangers.length) return toolProblem(`Answer with the options, one a line: ${question.options.join(', ')}. Not: ${strangers.join(', ')}.`);
        if (question.kind === 'one' && chosen.length > 1) return toolProblem('That question takes one choice.');
      }
      return afterChange(env, args.projectId, args.documentId, { answer: { index: args.index, text: args.text, answer: args.answer } });
    },
  },
];
