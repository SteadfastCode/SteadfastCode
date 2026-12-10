// The notifications bell (2026-12-10, migrations/0031_notification_bell.sql). The bell in the
// admin's top bar lists the same queue the box sends to Daniel's phone (server/notify.js,
// migrations/0014_push.sql): a new lead, a signed contract or care plan, a client's upload or
// request. Opening the bell marks what it showed as read.
//
// It also adds the first notifications that come from time passing rather than from someone doing
// something: complaint reminders. A complaint still open on the day its acknowledgment is due gets
// one, and another once it's late (docs/complaints.md promises an answer within two business days).
// Pages has no clock of its own, so they're checked whenever the bell asks for the list, which every
// admin page does about once a minute. The box then pushes them like any other notification.

import { notifyDaniel } from './notify.js';
import { ackDue, today } from './complaints.js';

/** How many notifications the bell lists. Older ones stay in the table. */
export const FEED_SIZE = 40;

/** Said when the column isn't there yet (the migration hasn't been run). */
export const NOT_READY = 'Notifications aren’t ready yet: migration 0031_notification_bell.sql hasn’t been run on the database.';

const COMPLAINTS_URL = 'https://steadfastcode.tech/admin/complaints';

/**
 * Which reminder a complaint is owed today, or null. Only an open, unacknowledged complaint gets one
 * (acknowledging it is what the reminder asks for), each stage only once, and never "due" after "late". One logged
 * on or after its due day gets none: Daniel is the one who just wrote it down, so he knows.
 */
export function complaintReminder(row, onDay) {
  // An automatic receipt (a complaint from the web form) stamps acknowledged_on while the status
  // stays open for Daniel to look at; that counts as acknowledged, the same as on the complaints log.
  if (row.status !== 'open' || row.acknowledged_on) return null;
  const due = ackDue(row.received_on);
  const loggedOn = row.created_at ? today(new Date(row.created_at)) : row.received_on;
  if (loggedOn >= due) return null;
  if (onDay > due && row.reminded !== 'late') {
    return {
      stage: 'late',
      title: `Complaint late: ${row.who}`,
      body: `Still open, and the acknowledgment was due ${due}. ${row.summary}`,
    };
  }
  if (onDay === due && !row.reminded) {
    return {
      stage: 'due',
      title: `Complaint due today: ${row.who}`,
      body: `Acknowledge it today, so the answer is inside two business days. ${row.summary}`,
    };
  }
  return null;
}

/**
 * Queue the complaint reminders that are owed. The UPDATE goes first and only the page that wins
 * it queues the notification, so two admin pages asking at once can't send the same one twice.
 * Quiet when the complaints table or its column isn't there yet.
 */
export async function queueComplaintReminders(env, now = new Date()) {
  let rows;
  try {
    rows = (await env.INTAKE.prepare("SELECT id, who, summary, received_on, status, acknowledged_on, created_at, reminded FROM complaints WHERE status = 'open' AND acknowledged_on IS NULL LIMIT 200").all()).results;
  } catch {
    return 0;
  }
  const onDay = today(now);
  let queued = 0;
  for (const row of rows) {
    const reminder = complaintReminder(row, onDay);
    if (!reminder) continue;
    const won = await env.INTAKE.prepare('UPDATE complaints SET reminded = ? WHERE id = ? AND reminded IS ?')
      .bind(reminder.stage, row.id, row.reminded ?? null).run();
    if (!won.meta?.changes) continue;
    const ok = await notifyDaniel(env, { kind: 'complaint', title: reminder.title, body: reminder.body, url: COMPLAINTS_URL });
    if (ok) queued += 1;
  }
  return queued;
}

/** A row as the bell shows it. */
export function notificationFromRow(row) {
  return {
    id: row.id,
    at: row.at,
    kind: row.kind,
    title: row.title,
    body: row.body,
    url: row.url,
    read: Boolean(row.read_at),
  };
}

/** The newest notifications and how many are unread. Throws if the migration hasn't been run. */
export async function notificationFeed(env, now = new Date()) {
  await queueComplaintReminders(env, now);
  const rows = await env.INTAKE.prepare('SELECT id, at, kind, title, body, url, read_at FROM notifications ORDER BY id DESC LIMIT ?')
    .bind(FEED_SIZE).all();
  const unread = await env.INTAKE.prepare('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL').first();
  return { notifications: rows.results.map(notificationFromRow), unread: unread?.n ?? 0 };
}

/**
 * Mark read everything up to the newest one the bell showed. Bounded by that id, so a notification
 * that arrives while the list is open still counts as new.
 */
export async function markRead(env, upTo, now = new Date()) {
  const id = Number(upTo);
  if (!Number.isInteger(id) || id < 1) return { error: 'Say which notifications were seen.' };
  await env.INTAKE.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL AND id <= ?')
    .bind(now.toISOString(), id).run();
  return { ok: true };
}

/**
 * Mark read the notification Daniel just tapped on his phone (2026-12-10). Tapping it opened its
 * page, but the bell still showed it as new, so he had to clear it twice. The box's push carries
 * the row's id (`nid`, steadfast-ai scripts/push.mjs), which names it exactly. A push sent before
 * that change, or with the app open, may have only the title and the address; then every unread
 * one with that title and address is marked, which is the one tapped and any exact repeat of it.
 */
export async function markTapped(env, { id, title, url }, now = new Date()) {
  const at = now.toISOString();
  const rowId = Number(id);
  if (Number.isInteger(rowId) && rowId > 0) {
    const done = await env.INTAKE.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL AND id = ?').bind(at, rowId).run();
    return { ok: true, marked: done.meta?.changes ?? 0 };
  }
  const cleanTitle = String(title ?? '').slice(0, 120);
  if (!cleanTitle) return { error: 'Say which notification was tapped.' };
  const cleanUrl = url ? String(url).slice(0, 300) : null;
  // A row with no address is pushed with the inbox's, so the inbox's matches those too.
  const done = await env.INTAKE.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL AND title = ? AND (url IS ? OR (url IS NULL AND ? = ?))')
    .bind(at, cleanTitle, cleanUrl, cleanUrl, INBOX_URL).run();
  return { ok: true, marked: done.meta?.changes ?? 0 };
}

/** Where a push with no address of its own opens (steadfast-ai scripts/push.mjs). */
export const INBOX_URL = 'https://steadfastcode.tech/admin/inbox';
