// The admin's navigation (Daniel, 2026-12-10): in the app the tab bar is five pages and stays five,
// every other page is in Settings, and the top bar holds only the menu, the title and the bell.
// Also the notifications behind the bell (server/notifications.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { complaintReminder, markRead } from '../server/notifications.js';

const appJs = fs.readFileSync('public/admin/app.js', 'utf8');
const toolsJs = fs.readFileSync('public/admin/tools.js', 'utf8');

test('the app’s tab bar is the same five pages, and only those five', () => {
  const list = appJs.match(/const TAB_BAR = \[([^\]]*)\]/);
  assert.ok(list, 'app.js names its tabs in TAB_BAR');
  const tabs = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  // Changing this list is Daniel's call, not a side effect of adding a page: a new admin page goes
  // in the header nav and shows up in the app's Settings → Pages on its own.
  assert.deepEqual(tabs, ['/admin', '/admin/leads', '/admin/inbox', '/admin/care', '/admin/usage']);
  assert.match(appJs, /TAB_BAR\.map\(/, 'the bar is built from TAB_BAR, not from every link in the nav');
  assert.match(appJs, /!TAB_BAR\.includes\(/, 'the pages that aren’t tabs go in the Settings menu');
});

test('every admin page lists the same pages in its header, so Settings → Pages is the same everywhere', () => {
  const pages = ['src/pages/admin.astro', ...fs.readdirSync('src/pages/admin').filter((f) => f.endsWith('.astro')).map((f) => `src/pages/admin/${f}`)];
  const navOf = (file) => {
    const nav = fs.readFileSync(file, 'utf8').match(/<nav aria-label="Admin">(.*?)<\/nav>/);
    assert.ok(nav, `${file} has the admin nav`);
    return [...nav[1].matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  };
  const first = navOf(pages[0]);
  assert.ok(first.includes('/admin/complaints'));
  for (const file of pages) assert.deepEqual(navOf(file), first, file);
});

test('in the app the theme switch is in Settings and the top bar is the menu, the title and the bell', () => {
  assert.match(appJs, /id="m-theme"/, 'the Settings menu has a place for the theme switch');
  assert.match(toolsJs, /getElementById\('m-theme'\)/, 'tools.js puts the theme switch there in the app');
  assert.match(toolsJs, /onProjectPage && !inApp/, 'the layout switch never shows in the app');
  assert.match(appJs, /head\.prepend\(btn\)/, 'the menu button comes first');
  assert.match(appJs, /html\.in-app \.admin-head nav\{display:none\}/, 'the page links are off the top bar in the app');
});

const complaint = (over = {}) => ({ id: 1, who: 'Jane', summary: 'The menu page is wrong.', status: 'open', acknowledged_on: null, received_on: '2026-12-07', created_at: '2026-12-07T15:00:00Z', reminded: null, ...over });

test('a complaint gets a reminder on its due day and another once it’s late, each once', () => {
  // Received Monday the 7th, so the acknowledgment is due Wednesday the 9th.
  assert.equal(complaintReminder(complaint(), '2026-12-08'), null, 'not due yet');
  assert.equal(complaintReminder(complaint(), '2026-12-09').stage, 'due');
  assert.match(complaintReminder(complaint(), '2026-12-09').title, /due today: Jane/);
  assert.equal(complaintReminder(complaint({ reminded: 'due' }), '2026-12-09'), null, 'due goes once');
  assert.equal(complaintReminder(complaint({ reminded: 'due' }), '2026-12-10').stage, 'late');
  assert.equal(complaintReminder(complaint(), '2026-12-10').stage, 'late', 'a missed due day goes straight to late');
  assert.equal(complaintReminder(complaint({ reminded: 'late' }), '2026-12-11'), null, 'late goes once');
});

test('no reminder once it’s acknowledged or settled, or when it was logged already due', () => {
  for (const status of ['acknowledged', 'resolved', 'escalated', 'dismissed']) assert.equal(complaintReminder(complaint({ status }), '2026-12-10'), null, status);
  assert.equal(complaintReminder(complaint({ acknowledged_on: '2026-12-07' }), '2026-12-10'), null, 'an automatic receipt counts');
  assert.equal(complaintReminder(complaint({ created_at: '2026-12-09T15:00:00Z' }), '2026-12-10'), null, 'Daniel wrote it down on the due day');
});

test('marking read needs the newest id the bell showed', async () => {
  const calls = [];
  const env = { INTAKE: { prepare: (sql) => ({ bind: (...args) => ({ run: async () => { calls.push([sql, args]); return {}; } }) }) } };
  assert.match((await markRead(env, 'all')).error, /which/);
  assert.deepEqual(await markRead(env, 12, new Date('2026-12-10T05:00:00Z')), { ok: true });
  assert.deepEqual(calls[0][1], ['2026-12-10T05:00:00.000Z', 12]);
  assert.match(calls[0][0], /read_at IS NULL AND id <= \?/);
});

test('the migration adds the columns the bell and the reminders use', () => {
  const sql = fs.readFileSync('migrations/0031_notification_bell.sql', 'utf8');
  assert.match(sql, /ALTER TABLE notifications ADD COLUMN read_at TEXT/);
  assert.match(sql, /ALTER TABLE complaints ADD COLUMN reminded TEXT/);
});

// Daniel's project page in tabs (2026-12-23): every card is on one tab and only one, and every tab
// has cards, so organizing the page never loses a card or leaves an empty tab.
test('each card on the admin project page is on exactly one tab', () => {
  const projectJs = fs.readFileSync('public/intake/project.js', 'utf8');
  const tabIds = [...projectJs.match(/const ADMIN_TABS = \[(.*)\];/)[1].matchAll(/\['(\w+)', '[^']+'\]/g)].map((m) => m[1]);
  assert.deepEqual(tabIds, ['overview', 'intake', 'work', 'client']);
  const byTab = projectJs.match(/if \(admin\) return \(\{ (.*) \}\)\[tab\]/)[1];
  const parts = Object.fromEntries([...byTab.matchAll(/(\w+): \{ ([^}]*) \}/g)].map((m) => [m[1], [...m[2].matchAll(/(\w+):/g)].map((k) => k[1])]));
  assert.deepEqual(Object.keys(parts), tabIds);
  const cards = Object.values(parts).flat();
  assert.equal(new Set(cards).size, cards.length, 'a card is on two tabs');
  for (const card of ['status', 'scope', 'launch', 'activity', 'visits', 'questions', 'fields', 'requests', 'assets', 'files', 'link', 'documents']) {
    assert.ok(cards.includes(card), `${card} is on no tab`);
  }
});

// Each tab's wide-screen shape (2026-12-23) names cards by the keys the page gives them.
test('each tab’s wide rows and aside name cards that tab shows', () => {
  const projectJs = fs.readFileSync('public/intake/project.js', 'utf8');
  const shapes = projectJs.match(/const ADMIN_SHAPES = \{([\s\S]*?)\n  \};/)[1];
  const onTab = { overview: ['status', 'launchcard', 'activity', 'scope', 'visits'], intake: ['qmenu', 's-package'], work: ['assets', 'requests', 'files'], client: ['linkscard', 'documents', 'signcard', 'labcard'] };
  for (const [, tab, body] of shapes.matchAll(/(\w+): \{ ([^}]*) \}/g)) {
    for (const [, key] of body.matchAll(/'([\w-]+)'/g)) assert.ok(onTab[tab].includes(key), `${key} isn’t on ${tab}`);
  }
});
