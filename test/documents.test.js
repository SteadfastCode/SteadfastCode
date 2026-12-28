// Shared documents (server/documents.js, public/intake/markdown.js): what Markdown turns into and
// what it can't, that the server and the page agree on which checklist line is which, and the
// routes against the real migration: drafts stay Daniel's, ticks and edits don't undo each other,
// and the words an edit replaces are kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { renderMarkdown, tasksIn, tickTask, questionsIn, answerQuestion } from '../public/intake/markdown.js';
import { listDocuments, NOT_READY } from '../server/documents.js';
import { onRequestPost as start } from '../functions/api/admin/projects/[id]/documents/index.js';
import { onRequestGet as adminRead, onRequestPatch as adminChange, onRequestDelete as adminRemove } from '../functions/api/admin/projects/[id]/documents/[doc].js';
import { onRequestGet as clientRead, onRequestPatch as clientChange } from '../functions/api/client/documents/[doc].js';

const CHECKLIST = '## Store\n\n- [ ] Pick a plan\n- [x] Open the account\n- [ ] Add products';

/** D1 over node:sqlite, with the real migration and the two tables a change also writes to. */
function d1({ migrated = true, withoutFillIn = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, answers TEXT)');
  db.exec('CREATE TABLE project_events (id INTEGER PRIMARY KEY, project_id TEXT, at TEXT, who TEXT, what TEXT)');
  db.exec('CREATE TABLE notifications (id INTEGER PRIMARY KEY, at TEXT, kind TEXT, title TEXT, body TEXT, url TEXT)');
  if (migrated) db.exec(fs.readFileSync(new URL('../migrations/0034_project_docs.sql', import.meta.url), 'utf8'));
  if (migrated && !withoutFillIn) db.exec(fs.readFileSync(new URL('../migrations/0036_doc_fill_in.sql', import.meta.url), 'utf8'));
  const answers = JSON.stringify({ businessName: 'Pat Plumbing', contactName: 'Pat Smith' });
  for (const id of ['p1', 'p2']) db.prepare('INSERT INTO projects (id, answers) VALUES (?, ?)').run(id, answers);
  const statement = (sql, args = []) => ({
    bind: (...more) => statement(sql, more),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  const INTAKE = { prepare: (sql) => statement(sql), batch: async (all) => { const done = []; for (const one of all) done.push(await one.run()); return done; } };
  return { db, env: { INTAKE }, answers };
}

/** The routes as each side calls them, for one database. */
function sides({ env, answers }) {
  const request = (body) => ({ json: async () => body });
  const read = async (response) => ({ status: response.status, ...(await response.json()) });
  const client = (project, person) => ({ project: { id: project, answers }, person });
  return {
    start: async (body, id = 'p1') => read(await start({ request: request(body), env, params: { id } })),
    adminRead: async (doc, id = 'p1') => read(await adminRead({ env, params: { id, doc } })),
    admin: async (doc, body, id = 'p1') => read(await adminChange({ request: request(body), env, params: { id, doc } })),
    remove: async (doc, id = 'p1') => read(await adminRemove({ env, params: { id, doc } })),
    clientRead: async (doc, id = 'p1') => read(await clientRead({ env, params: { doc }, data: client(id, null) })),
    client: async (doc, body, { id = 'p1', person = { id: 'pe1', name: 'Sam' } } = {}) => read(await clientChange({ request: request(body), env, params: { doc }, data: client(id, person) })),
  };
}

test('Markdown becomes headings, lists, tables, links and checkboxes', () => {
  const html = renderMarkdown('# Top\n\nA **bold** word, *one* more and `a_b_c`.\nSame paragraph.\n\n- One\n  - Inside\n- Two\n\n3. Third\n4. Fourth\n\n| A | B |\n| --- | --- |\n| 1 | [site](https://example.com/a_b_c) |\n\n---\n\n> Said\n\n```\n- [ ] not a task\n```');
  assert.match(html, /<h3>Top<\/h3>/, 'the document’s own name is the h2');
  assert.match(html, /<p>A <strong>bold<\/strong> word, <em>one<\/em> more and <code>a_b_c<\/code>\. Same paragraph\.<\/p>/);
  assert.match(html, /<ul><li>One<ul><li>Inside<\/li><\/ul><\/li><li>Two<\/li><\/ul>/);
  assert.match(html, /<ol start="3"><li>Third<\/li><li>Fourth<\/li><\/ol>/);
  assert.match(html, /<th>A<\/th><th>B<\/th>.*<td>1<\/td><td><a href="https:\/\/example\.com\/a_b_c" target="_blank" rel="noopener noreferrer">site<\/a><\/td>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<blockquote><p>Said<\/p><\/blockquote>/);
  assert.match(html, /<pre>- \[ \] not a task<\/pre>/);
  assert.match(renderMarkdown('See https://example.com/x.'), /<a href="https:\/\/example\.com\/x"[^>]*>https:\/\/example\.com\/x<\/a>\./, 'the full stop isn’t part of the address');
});

test('nothing typed into a document can become markup or a script link', () => {
  for (const attack of [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '- [ ] <b onclick=alert(1)>x</b>', '| <i>a</i> |\n| --- |\n| <svg onload=alert(1)> |',
    '[x](javascript:alert(1))', '[x](data:text/html,hi)', '[x](https://example.com/"onmouseover="alert(1))', '[<b>x</b>](https://example.com)',
    '```\n</pre><script>alert(1)</script>\n```', '# <script>', '\u00000\u0000 `code`', 'https://example.com/"onclick="x',
    '?? <script>alert(1)</script>', '?? Name?\n>> </textarea><script>alert(1)</script>', '?? "onfocus="alert(1)',
    '?? Pick [a" onclick="x, <b>b</b>]', '?? One ("><script>x</script>, b)', '?? Short\n>> " autofocus onfocus="x',
  ]) {
    const html = renderMarkdown(attack, { canTick: true, editable: true });
    const tags = [...html.matchAll(/<\/?([a-z0-9]+)([^>]*)>/gi)];
    for (const [tag, name, attributes] of tags) {
      assert.match(name, /^(p|h3|ul|li|label|input|textarea|button|svg|path|span|div|table|thead|tbody|tr|th|td|pre|code|a)$/, `${attack} made ${tag}`);
      // Inside a quoted value an escaped `" onclick="` is only text, so values are set aside first.
      assert.doesNotMatch(attributes.replace(/="[^"]*"/g, '=""'), /\son\w+=/i, `${attack} made ${tag}`);
      if (name === 'a' && attributes) assert.match(attributes, /^ href="https:\/\/[^"]*" target="_blank" rel="noopener noreferrer"$/, attack);
    }
  }
});

test('the page and the server count the same checklist lines, whatever is around them', () => {
  const body = '- [ ] First\n  - [x] Inside | with a bar\n1. [ ] Numbered\n\n| a | b |\n| - | - |\n| 1 | 2 |\n- [ ] After a | table\n---\n```\n- [ ] in code\n```\n> - [ ] quoted\n\ntext\n* [X] Last';
  const tasks = tasksIn(body);
  assert.deepEqual(tasks.map((task) => [task.text, task.done]), [['First', false], ['Inside | with a bar', true], ['Numbered', false], ['After a | table', false], ['Last', true]]);
  const boxes = [...renderMarkdown(body).matchAll(/data-task="(\d+)"( checked)?/g)].map((box) => [Number(box[1]), !!box[2]]);
  assert.deepEqual(boxes.sort((a, b) => a[0] - b[0]), tasks.map((task, index) => [index, task.done]));
  assert.match(renderMarkdown('- [ ] A'), / disabled>/);
  assert.doesNotMatch(renderMarkdown('- [ ] A', { canTick: true }), /disabled/);
});

test('a question line draws an answer box, and its answer is the >> lines under it', () => {
  const body = '?? Store name?\n>> Pat’s\n>>\n>> Plumbing\n\n```\n?? not a question\n```\nSome words\n?? Second?\n- item';
  const questions = questionsIn(body);
  assert.deepEqual(questions.map((one) => [one.text, one.answer, one.line, one.end]), [['Store name?', 'Pat’s\n\nPlumbing', 0, 3], ['Second?', '', 9, 9]]);
  const html = renderMarkdown(body, { canTick: true });
  assert.match(html, /<label for="doc-q0">Store name\?<\/label><textarea id="doc-q0" data-question="0"[^>]*>Pat’s\n\nPlumbing<\/textarea>/);
  assert.match(html, /<p>Some words<\/p>/, 'a question ends the paragraph above it');
  assert.match(html, /data-question="1"/);
  assert.match(renderMarkdown('?? A'), / disabled>/, 'read-only where nothing can be ticked');

  assert.equal(answerQuestion(body, { index: 1, text: 'Second?', answer: 'Yes\r\n\nreally  ' }), body.replace('?? Second?', '?? Second?\n>> Yes\n>>\n>> really'));
  assert.equal(answerQuestion(body, { index: 0, text: 'Store name?', answer: '' }), body.replace('\n>> Pat’s\n>>\n>> Plumbing', ''));
  assert.equal(answerQuestion(`?? New\n${body}`, { index: 0, text: 'Store name?', answer: 'X' }), `?? New\n${body}`.replace('>> Pat’s\n>>\n>> Plumbing', '>> X'), 'finds a question that moved');
  assert.equal(answerQuestion(body, { index: 0, text: 'Gone?', answer: 'X' }), null);
  assert.equal(answerQuestion('  ?? Indented\n- x', { index: 0, text: 'Indented', answer: 'a' }), '  ?? Indented\n  >> a\n- x');
});

test('a numbered or bulleted list item can be a question and keep its number', () => {
  const body = 'Intro\n\n1. ?? Which colors?\n   >> Blue\n   >> and gold\n2. ?? Any logo?\n3. Plain item\n\n- ?? Bullet question';
  const questions = questionsIn(body);
  assert.deepEqual(questions.map((one) => [one.text, one.answer]), [['Which colors?', 'Blue\nand gold'], ['Any logo?', ''], ['Bullet question', '']]);

  const html = renderMarkdown(body, { canTick: true });
  assert.match(html, /<ol><li><div class="doc-question"><label for="doc-q0">Which colors\?<\/label><textarea[^>]*>Blue\nand gold<\/textarea>/, 'the first item is a question box, inside the list');
  assert.match(html, /<li><div class="doc-question"><label for="doc-q1">Any logo\?/);
  assert.match(html, /<li>Plain item<\/li><\/ol>/, 'one list, so the numbers carry on');
  assert.doesNotMatch(html, /\?\? /, 'no question mark pair is left showing as text');
  assert.match(html, /<ul><li><div class="doc-question"><label for="doc-q2">Bullet question/);

  // The answer goes under the item's words, so the list stays one list.
  assert.equal(answerQuestion(body, { index: 1, text: 'Any logo?', answer: 'Not yet' }), body.replace('2. ?? Any logo?', '2. ?? Any logo?\n   >> Not yet'));
  assert.equal(answerQuestion(body, { index: 0, text: 'Which colors?', answer: 'Red' }), body.replace('   >> Blue\n   >> and gold', '   >> Red'));
  assert.equal(answerQuestion('10) ?? Q', { index: 0, text: 'Q', answer: 'a' }), '10) ?? Q\n    >> a');

  const editable = renderMarkdown(body, { editable: true });
  assert.match(editable, /<li class="doc-line" data-lines="2-4"><div class="doc-question">/, 'its pencil covers the answer lines too');
});

test('four kinds of question: short, long, tick all that apply and pick one', () => {
  const body = '?? Store name?\n>> Pat’s\n??? Tell me about the shop\n?? Which days? [Mon, Tue, Wed]\n>> Mon\n>> Wed\n?? Ship abroad? (Yes, No)\n>> No';
  const questions = questionsIn(body);
  assert.deepEqual(questions.map((one) => [one.kind, one.label, one.options]), [
    ['short', 'Store name?', []], ['long', 'Tell me about the shop', []], ['many', 'Which days?', ['Mon', 'Tue', 'Wed']], ['one', 'Ship abroad?', ['Yes', 'No']],
  ]);
  assert.equal(questions[2].answer, 'Mon\nWed');

  const html = renderMarkdown(body, { canTick: true });
  assert.match(html, /<input type="text" id="doc-q0" data-question="0"[^>]*value="Pat’s">/, 'a short question is a one-line box');
  assert.match(html, /<textarea id="doc-q1" data-question="1" rows="5"/, 'a long one is a bigger box');
  assert.match(html, /<div class="doc-question doc-choices" role="group" aria-labelledby="doc-q2" data-question="2" data-kind="many"><p class="doc-ask" id="doc-q2">Which days\?<\/p><label><input type="checkbox" name="doc-q2" value="Mon" checked> Mon<\/label><label><input type="checkbox" name="doc-q2" value="Tue"> Tue<\/label><label><input type="checkbox" name="doc-q2" value="Wed" checked> Wed/);
  assert.match(html, /<input type="radio" name="doc-q3" value="Yes"> Yes<\/label><label><input type="radio" name="doc-q3" value="No" checked> No/);
  assert.match(renderMarkdown('?? Days? [A, B]'), /type="checkbox"[^>]* disabled>/, 'read-only where nothing can be answered');

  // A choice's answer is one line per choice.
  assert.equal(answerQuestion(body, { index: 2, text: 'Which days? [Mon, Tue, Wed]', answer: 'Tue' }), body.replace('>> Mon\n>> Wed', '>> Tue'));
  // A short answer written over several lines keeps them in a bigger box.
  assert.match(renderMarkdown('?? Name?\n>> one\n>> two'), /<textarea id="doc-q0"/);
});

test('words in brackets only become choices when they look like a list of them', () => {
  const kinds = (line) => questionsIn(line).map((one) => one.kind)[0];
  assert.equal(kinds('?? See [the site](https://example.com)'), 'short', 'a link is not choices');
  assert.equal(kinds('?? Your email (optional)'), 'short', 'one word in brackets is not choices');
  assert.equal(kinds('?? Sizes[S, M]'), 'short', 'the bracket needs a space before it');
  assert.equal(kinds('??? Anything else (a lot, or a little)'), 'one', 'two options are choices, even on ???');
  assert.equal(kinds('1. ?? Which? [A, B]'), 'many', 'in a list too');
  assert.match(renderMarkdown('1. ?? Which? [A, B]\n2. Next'), /<ol><li><div class="doc-question doc-choices"/);
});

test('an editable page marks each block and list item with the lines it came from', () => {
  const html = renderMarkdown('# Top\n\nOne\ntwo\n\n- a\n  more\n  - [ ] b\n\n?? Q\n>> A', { editable: true });
  const marks = [...html.matchAll(/data-lines="(\d+-\d+)"/g)].map((mark) => mark[1]);
  assert.deepEqual(marks, ['0-0', '2-3', '5-6', '7-7', '9-10']);
  assert.equal([...html.matchAll(/class="doc-pencil" data-edit-lines/g)].length, 5);
  assert.doesNotMatch(renderMarkdown('# Top\n- a'), /data-lines|doc-pencil/, 'not unless asked');
});

test('a tick changes one mark and nothing else, and finds a line that has moved', () => {
  assert.equal(tickTask(CHECKLIST, { index: 0, text: 'Pick a plan', done: true }), CHECKLIST.replace('[ ] Pick', '[x] Pick'));
  assert.equal(tickTask(CHECKLIST, { index: 1, text: 'Open the account', done: false }), CHECKLIST.replace('[x]', '[ ]'));
  const moved = `- [ ] New first\n${CHECKLIST}`;
  assert.equal(tickTask(moved, { index: 0, text: 'Pick a plan', done: true }), moved.replace('[ ] Pick', '[x] Pick'));
  assert.equal(tickTask(CHECKLIST, { index: 0, text: 'Gone', done: true }), null);
  assert.equal(tickTask('- [ ] Other\n- [ ] Same\n- [ ] Same', { index: 0, text: 'Same', done: true }), null, 'two alike: it doesn’t guess');
  assert.equal(tickTask('- [ ] Costs $& and $1', { index: 0, text: 'Costs $& and $1', done: true }), '- [x] Costs $& and $1');
});

test('a document is a draft only Daniel sees until he shares it, and only its own project ever does', async () => {
  const store = d1();
  const call = sides(store);
  assert.equal((await call.start({ title: ' ' })).status, 400);
  assert.equal((await call.start({ title: 'Too long', body: 'x'.repeat(60_001) })).status, 400);
  const { id, status, documents } = await call.start({ title: ' Store  setup ', body: CHECKLIST });
  assert.equal(status, 201);
  assert.deepEqual([documents[0].title, documents[0].tasks, documents[0].tasksDone, documents[0].shared], ['Store setup', 3, 1, false]);

  assert.deepEqual(await listDocuments(store.env, 'p1', 'client'), []);
  assert.equal((await call.clientRead(id)).status, 404);
  assert.equal((await call.client(id, { tick: { index: 0, text: 'Pick a plan', done: true } })).status, 404);
  await call.admin(id, { tick: { index: 0, text: 'Pick a plan', done: true } });
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM project_events').get().n, 0, 'work on a draft isn’t in the activity they see');

  assert.equal((await call.admin(id, { shared: true })).document.shared, true);
  assert.equal((await call.clientRead(id)).document.title, 'Store setup');
  assert.equal((await call.clientRead(id)).versions, undefined, 'earlier versions are Daniel’s');
  assert.equal((await call.clientRead(id, 'p2')).status, 404, 'another client');
  assert.equal((await call.client(id, { body: 'x', version: 2 }, { id: 'p2' })).status, 404);
  assert.equal((await call.adminRead(id, 'p2')).status, 404);

  await call.admin(id, { shared: false });
  assert.equal((await call.clientRead(id)).status, 404, 'no longer shared');
  assert.deepEqual((await call.remove(id)).documents, []);
  assert.equal((await call.adminRead(id)).status, 404);
  assert.equal((await call.remove(id)).status, 404);
});

test('a client ticks and edits; sharing, naming, restoring and removing stay Daniel’s', async () => {
  const store = d1();
  const call = sides(store);
  const { id } = await call.start({ title: 'Setup', body: CHECKLIST });
  await call.admin(id, { shared: true });
  const ticked = await call.client(id, { tick: { index: 0, text: 'Pick a plan', done: true } });
  assert.deepEqual([ticked.document.tasksDone, ticked.document.updatedBy, ticked.documents[0].tasksDone], [2, 'Sam', 2]);
  const edited = await call.client(id, { body: `${ticked.document.body}\n- [ ] Ours`, title: 'Renamed', version: ticked.document.version });
  assert.deepEqual([edited.document.title, edited.document.tasks], ['Setup', 4]);
  assert.equal((await call.client(id, { shared: false })).status, 400);
  assert.equal((await call.client(id, { restore: 2 })).status, 400);
  assert.equal((await call.client(id, null)).status, 400);
  const shared = await call.client(id, { tick: { index: 3, text: 'Ours', done: true } }, { person: null });
  assert.equal(shared.document.updatedBy, 'Pat', 'a shared link signs as the project’s contact');

  assert.deepEqual(store.db.prepare('SELECT what FROM project_events ORDER BY id').all().map((event) => event.what), ['Daniel shared “Setup”', 'Sam updated “Setup”', 'Pat updated “Setup”']);
  const told = store.db.prepare('SELECT * FROM notifications').all();
  assert.equal(told.length, 1, 'one notification for a run of changes');
  assert.equal(told[0].title, 'Pat Plumbing: “Setup” changed');
});

test('a document shared to fill in can be ticked and answered by the client but not rewritten', async () => {
  const store = d1();
  const call = sides(store);
  const body = `${CHECKLIST}\n\n?? Store name?`;
  const { id } = await call.start({ title: 'Setup', body });
  const shared = await call.admin(id, { shared: true, clientEdits: false });
  assert.deepEqual([shared.document.shared, shared.document.clientEdits, shared.documents[0].clientEdits], [true, false, false]);

  const { document: opened } = await call.clientRead(id);
  assert.equal(opened.clientEdits, false, 'the page knows to leave out the Edit button and pencils');
  const rewrite = await call.client(id, { body: 'Mine', version: opened.version });
  assert.equal(rewrite.status, 403);
  assert.match(rewrite.error, /ticking off and answering/);
  assert.equal((await call.client(id, { tick: { index: 0, text: 'Pick a plan', done: true } })).document.tasksDone, 2);
  assert.match((await call.client(id, { answer: { index: 0, text: 'Store name?', answer: 'Pat’s' } })).document.body, />> Pat’s/);

  // Daniel can still change the words, and can open it up later.
  const daniels = await call.adminRead(id);
  assert.equal((await call.admin(id, { body: `${daniels.document.body}\n- [ ] More`, version: daniels.document.version })).status, 200);
  assert.equal((await call.admin(id, { clientEdits: true })).document.clientEdits, true);
  const now = await call.clientRead(id);
  assert.equal((await call.client(id, { body: 'Mine', version: now.document.version })).document.body, 'Mine');
});

test('the list counts the questions still to answer, for the orange badge, without sending the words', async () => {
  const store = d1();
  const call = sides(store);
  const { id, documents } = await call.start({ title: 'Setup', body: '?? Store name?\n?? Days? [Mon, Tue]\n>> Mon\n??? Anything else?' });
  assert.equal(documents[0].questionsOpen, 2);
  assert.equal(documents[0].body, undefined);
  await call.admin(id, { shared: true, clientEdits: false });
  const answered = await call.client(id, { answer: { index: 0, text: 'Store name?', answer: 'Pat’s' } });
  assert.equal(answered.documents[0].questionsOpen, 1);
  assert.equal(answered.document.questionsOpen, 1);
});

test('before migration 0036 every document is the editable kind, and choosing fill-in says what’s missing', async () => {
  const store = d1({ withoutFillIn: true });
  const call = sides(store);
  const { id, documents } = await call.start({ title: 'Setup', body: CHECKLIST });
  assert.equal(documents[0].clientEdits, true);
  const asked = await call.admin(id, { shared: true, clientEdits: false });
  assert.equal(asked.status, 503);
  assert.match(asked.error, /0036/);
  assert.equal((await call.adminRead(id)).document.shared, false, 'nothing was shared open by mistake');
});

test('an edit over somebody else’s is refused, a tick isn’t, and the replaced words can be put back', async () => {
  const store = d1();
  const call = sides(store);
  const { id } = await call.start({ title: 'Setup', body: CHECKLIST });
  await call.admin(id, { shared: true });
  const { document: opened } = await call.clientRead(id);
  const daniels = await call.admin(id, { title: 'Store setup', body: `- [ ] Before all\n${CHECKLIST}`, version: opened.version });
  assert.equal(daniels.document.title, 'Store setup');

  const late = await call.client(id, { body: 'Mine', version: opened.version });
  assert.equal(late.status, 409);
  assert.equal((await call.clientRead(id)).document.body, daniels.document.body, 'nothing was overwritten');
  const tick = await call.client(id, { tick: { index: 0, text: 'Pick a plan', done: true } });
  assert.match(tick.document.body, /\[ \] Before all[\s\S]*\[x\] Pick a plan/, 'ticked on the old page, landed on the right line');
  assert.equal((await call.client(id, { tick: { index: 9, text: 'Gone', done: true } })).status, 409);

  await call.client(id, { body: '', version: tick.document.version });
  const { versions } = await call.adminRead(id);
  assert.deepEqual(versions.map((old) => old.by), ['Sam', 'Daniel'], 'one for each edit, newest first; ticks add none');
  const back = await call.admin(id, { restore: versions[0].version });
  assert.equal(back.document.body, tick.document.body);
  assert.equal(back.versions.length, 3, 'the emptied one is kept too');
  assert.equal((await call.admin(id, { restore: 999 })).status, 404);
});

test('either side answers a question; an answer replacing earlier words keeps them', async () => {
  const store = d1();
  const call = sides(store);
  const { id } = await call.start({ title: 'Questions', body: '?? Store name?\n\n?? Hours?' });
  await call.admin(id, { shared: true });
  const first = await call.client(id, { answer: { index: 0, text: 'Store name?', answer: 'Pat’s Plumbing' } });
  assert.equal(first.document.body, '?? Store name?\n>> Pat’s Plumbing\n\n?? Hours?');
  assert.equal(first.document.updatedBy, 'Sam');
  assert.equal((await call.adminRead(id)).versions.length, 0, 'a first answer replaces nothing');
  const again = await call.admin(id, { answer: { index: 0, text: 'Store name?', answer: 'Pat Plumbing' } });
  assert.match(again.document.body, />> Pat Plumbing\n/);
  assert.equal(again.versions.length, 1, 'the earlier answer is kept');
  assert.equal((await call.client(id, { answer: { index: 5, text: 'Gone?', answer: 'x' } })).status, 409);
  assert.equal((await call.client(id, { answer: { index: 1, text: 'Hours?', answer: 'x'.repeat(60_001) } })).status, 400);
});

test('two changes landing together both survive', async () => {
  const store = d1();
  const call = sides(store);
  const { id } = await call.start({ title: 'Setup', body: CHECKLIST });
  await call.admin(id, { shared: true });
  await Promise.all([
    call.client(id, { tick: { index: 0, text: 'Pick a plan', done: true } }),
    call.admin(id, { tick: { index: 2, text: 'Add products', done: true } }),
  ]);
  assert.equal((await call.adminRead(id)).document.tasksDone, 3);
});

test('before migration 0034 the project still opens, and starting a document says what’s missing', async () => {
  const store = d1({ migrated: false });
  assert.deepEqual(await listDocuments(store.env, 'p1', 'daniel'), []);
  const answer = await sides(store).start({ title: 'Setup' });
  assert.deepEqual([answer.status, answer.error], [503, NOT_READY]);
});
