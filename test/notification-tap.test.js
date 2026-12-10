// A tapped push clears the same notification in the bell (server/notifications.js markTapped,
// 2026-12-10). Runs the real SQL against an in-memory SQLite shaped like D1's notifications table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { markTapped, INBOX_URL } from '../server/notifications.js';

/** Just enough of D1's prepare/bind/run over node:sqlite. */
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE notifications (id INTEGER PRIMARY KEY, title TEXT, url TEXT, read_at TEXT)');
  const intake = {
    prepare: (sql) => ({
      bind: (...args) => ({
        run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
      }),
    }),
  };
  const add = (title, url) => db.prepare('INSERT INTO notifications (title, url) VALUES (?, ?)').run(title, url);
  const unread = () => db.prepare('SELECT id FROM notifications WHERE read_at IS NULL ORDER BY id').all().map((row) => row.id);
  return { env: { INTAKE: intake }, add, unread };
}

const LOG = 'https://steadfastcode.tech/admin/complaints';

test('the id from the push marks exactly that one', async () => {
  const { env, add, unread } = fakeD1();
  add('Complaint: Sam', LOG);
  add('Complaint: Sam', LOG);
  assert.deepEqual(await markTapped(env, { id: '2', title: 'Complaint: Sam', url: LOG }), { ok: true, marked: 1 });
  assert.deepEqual(unread(), [1]);
});

test('without an id, the title and address find it, and nothing else', async () => {
  const { env, add, unread } = fakeD1();
  add('Complaint: Sam', LOG);
  add('Complaint: Jo', LOG);
  add('New lead', null);
  await markTapped(env, { title: 'Complaint: Sam', url: LOG });
  assert.deepEqual(unread(), [2, 3]);
  // A row with no address was pushed with the inbox's.
  await markTapped(env, { title: 'New lead', url: INBOX_URL });
  assert.deepEqual(unread(), [2]);
});

test('a tap that names nothing is refused', async () => {
  const { env } = fakeD1();
  assert.ok((await markTapped(env, {})).error);
});
