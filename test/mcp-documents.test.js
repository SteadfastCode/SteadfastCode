// The shared-documents tools on the MCP endpoint (2026-12-28). Run end to end against the real
// migration over node:sqlite, the way test/documents.test.js runs the page's routes: a JSON-RPC
// body goes into functions/api/mcp.js, and what comes back and what landed in the tables is what
// the tests read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as mcp from '../functions/api/mcp.js';
import { applyEdits, WHO } from '../server/mcp-documents.js';

const READ_TOKEN = 'read-only-0123456789abcdefghij';
const WRITE_TOKEN = 'read-write-0123456789abcdefghij';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, answers TEXT, status TEXT, updated_at TEXT)');
  db.exec('CREATE TABLE project_events (id INTEGER PRIMARY KEY, project_id TEXT, at TEXT, who TEXT, what TEXT)');
  db.exec('CREATE TABLE notifications (id INTEGER PRIMARY KEY, at TEXT, kind TEXT, title TEXT, body TEXT, url TEXT)');
  db.exec(fs.readFileSync(new URL('../migrations/0034_project_docs.sql', import.meta.url), 'utf8'));
  db.exec(fs.readFileSync(new URL('../migrations/0036_doc_fill_in.sql', import.meta.url), 'utf8'));
  db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('p1', JSON.stringify({ businessName: 'Pat Plumbing' }), 'building', '2026-12-20');
  db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('p2', JSON.stringify({ businessName: 'Deliverance Church' }), 'intake', '2026-12-21');
  const statement = (sql, args = []) => ({
    bind: (...more) => statement(sql, more),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  const INTAKE = { prepare: (sql) => statement(sql), batch: async (all) => { const done = []; for (const one of all) done.push(await one.run()); return done; } };
  return { db, env: { INTAKE, MCP_READ_TOKEN: READ_TOKEN, MCP_WRITE_TOKEN: WRITE_TOKEN, MCP_LOG_LEVEL: 'off' } };
}

async function call(env, name, args, token = WRITE_TOKEN) {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  const res = await mcp.onRequestPost({ request: new Request('https://steadfastcode.tech/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), env });
  const json = await res.json();
  if (json.error) return { error: json.error.message };
  const text = json.result.content[0].text;
  return json.result.isError ? { problem: text } : JSON.parse(text);
}

const BODY = '## Setup\n\n- [ ] Pick a plan\n- [ ] Add products\n\n1. ?? Which colors?\n2. ?? Any logo?';

test('a document is started as a draft, read back with its lines numbered, and listed on its project', async () => {
  const { env, db } = d1();
  const { added, note } = await call(env, 'steadfast_add_document', { projectId: 'p2', title: 'Launch checklist', body: BODY });
  assert.equal(added.shared, false);
  assert.match(note, /draft/);
  assert.deepEqual(added.tasks.map((t) => [t.index, t.text, t.done]), [[0, 'Pick a plan', false], [1, 'Add products', false]]);
  assert.deepEqual(added.questions.map((q) => [q.index, q.text]), [[0, 'Which colors?'], [1, 'Any logo?']], 'numbered questions are questions');

  const { projects } = await call(env, 'steadfast_list_documents', { project: 'deliverance' }, READ_TOKEN);
  assert.equal(projects.length, 1);
  assert.equal(projects[0].business, 'Deliverance Church');
  assert.deepEqual(projects[0].documents.map((d) => d.title), ['Launch checklist']);
  assert.equal(projects[0].documents[0].body, undefined, 'the list leaves the words out');

  const { document } = await call(env, 'steadfast_get_document', { projectId: 'p2', documentId: added.id }, READ_TOKEN);
  assert.equal(document.body, BODY);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_docs').get().n, 1);
});

test('a read token sees the documents but cannot change one', async () => {
  const { env } = d1();
  const { added } = await call(env, 'steadfast_add_document', { projectId: 'p1', title: 'Plan', body: 'One' });
  const res = await call(env, 'steadfast_edit_document', { projectId: 'p1', documentId: added.id, edits: [{ oldText: 'One', newText: 'Two' }] }, READ_TOKEN);
  assert.match(res.error, /needs the write grant/);
});

test('exact edits change the words, keep the old ones, and are signed as made through Claude', async () => {
  const { env, db } = d1();
  const { added } = await call(env, 'steadfast_add_document', { projectId: 'p1', title: 'Plan', body: BODY });
  const { document } = await call(env, 'steadfast_edit_document', { projectId: 'p1', documentId: added.id, edits: [{ oldText: 'Add products', newText: 'Add the first ten products' }], title: 'Store plan' });
  assert.equal(document.version, 2);
  assert.equal(document.title, 'Store plan');
  assert.match(document.body, /Add the first ten products/);
  assert.equal(document.updatedBy, WHO);
  assert.equal(document.earlierVersions[0].version, 1);
  assert.equal(db.prepare('SELECT body FROM project_doc_versions WHERE version = 1').get().body, BODY);

  const missing = await call(env, 'steadfast_edit_document', { projectId: 'p1', documentId: added.id, edits: [{ oldText: 'Not there', newText: 'x' }] });
  assert.match(missing.problem, /isn't in the document/);
});

test('a whole body needs the version it was written on, and an old one is refused', async () => {
  const { env } = d1();
  const { added } = await call(env, 'steadfast_add_document', { projectId: 'p1', title: 'Plan', body: 'One' });
  assert.match((await call(env, 'steadfast_edit_document', { projectId: 'p1', documentId: added.id, body: 'Two' })).problem, /needs the version/);
  assert.equal((await call(env, 'steadfast_edit_document', { projectId: 'p1', documentId: added.id, body: 'Two', version: 1 })).document.body, 'Two');
  const stale = await call(env, 'steadfast_edit_document', { projectId: 'p1', documentId: added.id, body: 'Three', version: 1 });
  assert.match(stale.problem, /changed this document.*Read it again/);
});

test('a line is ticked and a numbered question answered by index and text', async () => {
  const { env } = d1();
  const { added } = await call(env, 'steadfast_add_document', { projectId: 'p1', title: 'Plan', body: BODY });
  const ticked = await call(env, 'steadfast_tick_document_task', { projectId: 'p1', documentId: added.id, index: 1, text: 'Add products', done: true });
  assert.equal(ticked.document.tasks[1].done, true);
  assert.equal(ticked.document.tasksDone, 1);

  const answered = await call(env, 'steadfast_answer_document_question', { projectId: 'p1', documentId: added.id, index: 0, text: 'Which colors?', answer: 'Blue\nand gold' });
  assert.match(answered.document.body, /1\. \?\? Which colors\?\n   >> Blue\n   >> and gold\n2\. \?\? Any logo\?/);
  assert.equal(answered.document.questions[0].answer, 'Blue\nand gold');

  const wrong = await call(env, 'steadfast_answer_document_question', { projectId: 'p1', documentId: added.id, index: 0, text: 'Gone?', answer: 'x' });
  assert.match(wrong.problem, /changed/);
});

test('a document on another project, or an unknown project, is not found', async () => {
  const { env } = d1();
  const { added } = await call(env, 'steadfast_add_document', { projectId: 'p1', title: 'Plan', body: 'One' });
  assert.match((await call(env, 'steadfast_get_document', { projectId: 'p2', documentId: added.id })).problem, /isn't on this project/);
  assert.match((await call(env, 'steadfast_add_document', { projectId: 'nope', title: 'X' })).problem, /No project/);
});

test('a choice question shows its options and takes only them as an answer', async () => {
  const { env } = d1();
  const { added } = await call(env, 'steadfast_add_document', { projectId: 'p1', title: 'Plan', body: '?? Which days? [Mon, Tue]\n?? Ship abroad? (Yes, No)\n??? Anything else?' });
  assert.deepEqual(added.questions.map((q) => [q.kind, q.options]), [['many', ['Mon', 'Tue']], ['one', ['Yes', 'No']], ['long', undefined]]);
  assert.equal(added.clientEdits, true);
  const both = await call(env, 'steadfast_answer_document_question', { projectId: 'p1', documentId: added.id, index: 0, text: 'Which days? [Mon, Tue]', answer: 'Mon\nTue' });
  assert.equal(both.document.questions[0].answer, 'Mon\nTue');
  assert.match((await call(env, 'steadfast_answer_document_question', { projectId: 'p1', documentId: added.id, index: 0, text: 'Which days? [Mon, Tue]', answer: 'Sun' })).problem, /Not: Sun/);
  assert.match((await call(env, 'steadfast_answer_document_question', { projectId: 'p1', documentId: added.id, index: 1, text: 'Ship abroad? (Yes, No)', answer: 'Yes\nNo' })).problem, /one choice/);
});

test('edits must each match exactly once', () => {
  assert.deepEqual(applyEdits('a b a', [{ oldText: 'b', newText: 'c' }]), { body: 'a c a' });
  assert.match(applyEdits('a b a', [{ oldText: 'a', newText: 'c' }]).problem, /more than once/);
  assert.match(applyEdits('a', [{ oldText: '', newText: 'c' }]).problem, /no oldText/);
});
