// The lab card (server/lab.js): the build's list read safely, Daniel's changes on top, and the
// public answer the lab's landing page reads, which says nothing but which tests show and how finished.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { cleanManifest, mergeTest, checkLabChange, labHost, checkLabel, labelIdFor, loadLabels, loadOverrides } from '../server/lab.js';
import { onRequestPost as changeTest } from '../functions/api/admin/projects/[id]/lab.js';
import { onRequestGet as publicLab } from '../functions/api/lab.js';
import { onRequestGet as listLabels, onRequestPost as addLabel } from '../functions/api/admin/lab-labels/index.js';
import { onRequestPatch as changeLabel, onRequestDelete as deleteLabel } from '../functions/api/admin/lab-labels/[id].js';

const LIBRARY = new Set(['rough', 'feedback', 'ready']);
/** The library as mergeTest takes it: in order. */
const SHELF = [{ id: 'rough' }, { id: 'feedback' }, { id: 'ready' }];

/** D1 over node:sqlite, with the real migrations: enough of D1's shape for these routes. */
function d1({ upTo = 27 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, answers TEXT)');
  db.exec(readFileSync(new URL('../migrations/0025_lab_tests.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../migrations/0026_lab_labels.sql', import.meta.url), 'utf8'));
  if (upTo >= 27) db.exec(readFileSync(new URL('../migrations/0027_lab_test_labels.sql', import.meta.url), 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...more) => statement(sql, more),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => db.prepare(sql).run(...args),
  });
  return { db, INTAKE: { prepare: (sql) => statement(sql) } };
}

test('the build’s list is checked, and Daniel’s changes go on top', () => {
  const list = cleanManifest([
    { folder: 'halo-picker', name: 'The halo picker', status: 'rough', updated: '2026-11-24', shown: true },
    { folder: '../etc', name: 'x' },
    { folder: 'edges', name: 'Edges', status: 'odd', shown: false },
    { folder: 'two', name: 'Two', labels: ['ready', 'feedback', 'ready', '../x'] },
    null,
  ]);
  assert.deepEqual(list.map((t) => t.folder), ['halo-picker', 'edges', 'two']);
  assert.deepEqual(list[0].labels, ['rough'], 'an older build’s single status is a list of one');
  assert.deepEqual(list[2].labels, ['ready', 'feedback'], 'a build’s list, without repeats or junk');
  assert.equal(list[1].shown, false);
  assert.deepEqual(mergeTest(list[1], null, SHELF).labels, ['rough'], 'a label the library doesn’t have reads as rough');
  assert.deepEqual(mergeTest(list[1], null, [{ id: 'ready' }]).labels, ['ready'], 'or, with rough deleted, the first label left');
  assert.deepEqual(mergeTest(list[2], null, SHELF).labels, ['feedback', 'ready'], 'shown in the library’s order');
  assert.equal(mergeTest(list[0], null, SHELF).changed, false);
  const m = mergeTest(list[0], { shown: 0, labels: ['ready', 'feedback'], updated: '2026-11-25' }, SHELF);
  assert.deepEqual([m.shown, m.labels, m.updated, m.changed], [false, ['feedback', 'ready'], '2026-11-25', true]);
  assert.deepEqual(mergeTest(list[0], { labels: [] }, SHELF).labels, [], 'no labels, chosen, stands');
  assert.deepEqual(mergeTest(list[0], { labels: ['gone-label'] }, SHELF).labels, ['rough'], 'labels all since deleted give way to the build’s');
  assert.deepEqual(mergeTest(list[0], { labels: ['gone-label', 'ready'] }, SHELF).labels, ['ready'], 'a deleted one just drops off');
  assert.deepEqual(mergeTest(list[1], { shown: null, labels: null, updated: null }, SHELF).shown, false, 'nothing set leaves the build’s say');
  assert.equal(labHost('https://Lab.stdfst-deliverance.pages.dev/'), 'lab.stdfst-deliverance.pages.dev');
  assert.equal(labHost('lab.x.pages.dev/halo-picker/'), 'lab.x.pages.dev');
});

test('a change names one test and says something', () => {
  assert.ok(checkLabChange({}, LIBRARY).error);
  assert.ok(checkLabChange({ folder: 'halo-picker' }, LIBRARY).error, 'nothing to change');
  assert.ok(checkLabChange({ folder: 'halo-picker', status: 'done' }, LIBRARY).error, 'a status not in the library');
  assert.ok(checkLabChange({ folder: 'halo-picker', labels: ['ready', 'done'] }, LIBRARY).error, 'a label not in the library');
  assert.ok(checkLabChange({ folder: 'halo-picker', labels: 'ready' }, LIBRARY).error, 'labels is a list');
  assert.deepEqual(checkLabChange({ folder: 'halo-picker', labels: ['ready', 'feedback', 'ready'] }, LIBRARY), { folder: 'halo-picker', labels: ['ready', 'feedback'] });
  assert.deepEqual(checkLabChange({ folder: 'halo-picker', labels: [] }, LIBRARY), { folder: 'halo-picker', labels: [] }, 'none at all is a choice');
  assert.ok(checkLabChange({ folder: 'halo-picker', shown: 'yes' }, LIBRARY).error);
  assert.deepEqual(checkLabChange({ folder: 'halo-picker', shown: false }, LIBRARY), { folder: 'halo-picker', shown: false });
  assert.deepEqual(checkLabChange({ folder: 'halo-picker', status: 'feedback' }, LIBRARY), { folder: 'halo-picker', labels: ['feedback'] }, 'an older card’s status is a list of one');
  assert.deepEqual(checkLabChange({ folder: 'halo-picker', reset: true }, LIBRARY), { folder: 'halo-picker', reset: true });
});

test('the lab’s page gets only its own changes and the labels’ words, from any origin', async () => {
  const { db, INTAKE } = d1();
  db.prepare('INSERT INTO projects (id, answers) VALUES (?, ?)').run('p1', JSON.stringify({ labUrl: 'https://lab.stdfst-deliverance.pages.dev' }));
  db.prepare('INSERT INTO projects (id, answers) VALUES (?, ?)').run('p2', JSON.stringify({ labUrl: 'https://lab.stdfst-deliverance.pages.dev.evil.example' }));
  const row = db.prepare('INSERT INTO lab_tests (project_id, folder, shown, status, labels, updated, set_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  row.run('p1', 'halo-picker', 0, 'ready', JSON.stringify(['ready', 'feedback']), '2026-11-25', 'x');
  row.run('p1', 'transitions', null, null, null, null, 'x');
  row.run('p1', 'old-one', null, 'deleted-label', null, null, 'x');
  row.run('p1', 'set-before-0027', null, 'ready', null, null, 'x');
  row.run('p1', 'bare', null, null, '[]', null, 'x');
  row.run('p2', 'halo-picker', 1, null, null, null, 'x');
  const ask = (site) => publicLab({ request: new Request(`https://steadfastcode.tech/api/lab?site=${encodeURIComponent(site)}`), env: { INTAKE } });
  const r = await ask('lab.stdfst-deliverance.pages.dev');
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const body = await r.json();
  assert.deepEqual(body.tests, {
    'halo-picker': { shown: false, labels: ['feedback', 'ready'], status: 'feedback', updated: '2026-11-25' },
    transitions: {},
    'old-one': {},
    'set-before-0027': { labels: ['ready'], status: 'ready' },
    bare: { labels: [] },
  }, 'labels in the library’s order; one set before 0027 is a list of one; a deleted one is left out; none at all is sent as none');
  assert.deepEqual(body.labels.feedback, { text: 'Ready for feedback', tone: 'blue' });
  assert.deepEqual(Object.keys(body.labels), ['rough', 'feedback', 'ready'], 'every label, in order');
  assert.deepEqual((await (await ask('nobody.pages.dev')).json()).tests, {});
  assert.deepEqual(await (await ask('')).json(), { labels: {}, tests: {} });
});

test('a label is words and a colour, and a new one gets an id from its words', () => {
  assert.deepEqual(checkLabel({ text: '  Ready   for feedback ', tone: 'blue' }), { text: 'Ready for feedback', tone: 'blue' });
  assert.ok(checkLabel({ text: '', tone: 'blue' }).error);
  assert.ok(checkLabel({ text: 'x'.repeat(41), tone: 'blue' }).error);
  assert.ok(checkLabel({ text: 'Fine', tone: 'purple' }).error);
  assert.deepEqual(checkLabel({ tone: 'grey' }, { partial: true }), { tone: 'grey' });
  assert.ok(checkLabel({}, { partial: true }).error);
  assert.equal(labelIdFor('Ready for feedback!', new Set()), 'ready-for-feedback');
  assert.equal(labelIdFor('Ready', new Set(['ready', 'ready-2'])), 'ready-3');
  assert.equal(labelIdFor('¡¿!', new Set()), 'label');
});

test('the library: add, rename, recolour, reorder and delete, from the admin', async () => {
  const { INTAKE } = d1();
  const env = { INTAKE };
  const body = (b) => ({ json: async () => b });
  const ids = async () => (await loadLabels(env)).labels.map((l) => l.id);
  assert.deepEqual(await ids(), ['rough', 'feedback', 'ready'], 'migration 0026 seeds the three');
  assert.deepEqual((await (await listLabels({ env })).json()).labels.map((l) => l.text), ['Rough, still changing', 'Ready for feedback', 'Ready for your eyes']);

  const added = await addLabel({ request: body({ text: 'Done, go look', tone: 'green' }), env });
  assert.equal(added.status, 201);
  assert.deepEqual(await ids(), ['rough', 'feedback', 'ready', 'done-go-look'], 'a new label goes last');
  assert.equal((await addLabel({ request: body({ text: 'done, GO look', tone: 'grey' }), env })).status, 409, 'the same words twice is refused');

  await changeLabel({ request: body({ text: 'Have a look', tone: 'gold' }), env, params: { id: 'done-go-look' } });
  const renamed = (await loadLabels(env)).labels.find((l) => l.id === 'done-go-look');
  assert.deepEqual([renamed.text, renamed.tone], ['Have a look', 'gold'], 'renamed and recoloured, id unchanged');
  await changeLabel({ request: body({ sort: 5 }), env, params: { id: 'done-go-look' } });
  assert.equal((await ids())[0], 'done-go-look', 'moved to the top');
  assert.equal((await changeLabel({ request: body({ tone: 'pink' }), env, params: { id: 'ready' } })).status, 400);
  assert.equal((await changeLabel({ request: body({ tone: 'grey' }), env, params: { id: 'nope' } })).status, 404);

  assert.equal((await deleteLabel({ env, params: { id: 'done-go-look' } })).status, 200);
  assert.deepEqual(await ids(), ['rough', 'feedback', 'ready']);
  await deleteLabel({ env, params: { id: 'rough' } });
  await deleteLabel({ env, params: { id: 'feedback' } });
  assert.equal((await deleteLabel({ env, params: { id: 'ready' } })).status, 409, 'the last label stays');
});

test('before migration 0026 the card still works with the first two labels', async () => {
  const env = { INTAKE: { prepare: () => ({ all: async () => { throw new Error('D1_ERROR: no such table: lab_labels'); } }) } };
  const { labels, missing } = await loadLabels(env);
  assert.equal(missing, true);
  assert.deepEqual(labels.map((l) => l.id), ['rough', 'ready']);
  assert.equal((await addLabel({ request: { json: async () => ({ text: 'x', tone: 'blue' }) }, env })).status, 503);
});

test('the card saves a test’s labels as a list, and its first as the old status', async () => {
  const { db, INTAKE } = d1();
  db.prepare('INSERT INTO projects (id, answers) VALUES (?, ?)').run('p1', JSON.stringify({}));
  const env = { INTAKE };
  const post = (b) => changeTest({ request: { json: async () => b }, env, params: { id: 'p1' }, data: { email: 'daniel@example.com' } });
  db.exec('CREATE TABLE IF NOT EXISTS project_events (id INTEGER PRIMARY KEY, project_id TEXT, at TEXT, who TEXT, what TEXT)');
  const saved = await post({ folder: 'halo-picker', labels: ['ready', 'feedback'] });
  assert.equal(saved.status, 200, await saved.clone().text());
  const row = db.prepare('SELECT status, labels, updated FROM lab_tests WHERE folder = ?').get('halo-picker');
  assert.deepEqual([row.status, JSON.parse(row.labels)], ['ready', ['ready', 'feedback']]);
  assert.ok(row.updated, 'new labels date the test');
  await post({ folder: 'halo-picker', shown: false });
  assert.deepEqual(JSON.parse(db.prepare('SELECT labels FROM lab_tests WHERE folder = ?').get('halo-picker').labels), ['ready', 'feedback'], 'holding it back leaves its labels');
  await post({ folder: 'halo-picker', labels: [] });
  const none = db.prepare('SELECT status, labels FROM lab_tests WHERE folder = ?').get('halo-picker');
  assert.deepEqual([none.status, none.labels], [null, '[]'], 'none at all is saved as none');
  assert.equal((await post({ folder: 'halo-picker', labels: ['nope'] })).status, 400);
  const read = await loadOverrides(env, 'p1');
  assert.deepEqual(read.byFolder['halo-picker'].labels, []);
});

test('before migration 0027 a set status still reads, and a save asks for the migration', async () => {
  const { db, INTAKE } = d1({ upTo: 26 });
  db.prepare('INSERT INTO projects (id, answers) VALUES (?, ?)').run('p1', JSON.stringify({}));
  db.prepare('INSERT INTO lab_tests (project_id, folder, shown, status, updated, set_at) VALUES (?, ?, ?, ?, ?, ?)').run('p1', 'halo-picker', null, 'feedback', null, 'x');
  const read = await loadOverrides({ INTAKE }, 'p1');
  assert.equal(read.labelsMissing, true);
  assert.deepEqual(read.byFolder['halo-picker'].labels, ['feedback'], 'its one status is its one label');
  const r = await changeTest({ request: { json: async () => ({ folder: 'halo-picker', labels: ['ready', 'feedback'] }) }, env: { INTAKE }, params: { id: 'p1' }, data: { email: 'x' } });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /migration 0027/);
});
