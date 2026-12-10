// The complaints log (2026-12-10, migrations/0030_complaints.sql): the rules, kept pure for the
// tests. The process these follow is docs/complaints.md. A complaint moves along:
//
//   open → acknowledged → resolved
//                       → escalated (handed to the insurer or a lawyer: a claim, or a threat of one)
//   open → dismissed (spam, or not a complaint after all)
//
// Daniel moves it, on /admin/complaints. The promise in the process is an answer within two
// business days, so a complaint nobody has acknowledged by then is late, and the page says so.
//
// Since 2026-12-10 complaints also come in on their own (migrations/0032_complaints_inbound.sql):
// the form at /complaints (source 'form') and mail to complaints@steadfastcode.tech (source 'email',
// through workers/complaints-mail). A form complaint gets a receipt by email, which stamps
// acknowledged_on, and stays 'open' until Daniel has looked at it.

import { tidyMailText } from './mail-tidy.js';

export const CHANNELS = ['form', 'email', 'phone', 'message', 'in-person', 'review', 'other'];
export const CHANNEL_LABEL = {
  form: 'Website form',
  email: 'Email',
  phone: 'Phone',
  message: 'Client message',
  'in-person': 'In person',
  review: 'Online review',
  other: 'Other',
};

export const STATUSES = ['open', 'acknowledged', 'resolved', 'escalated', 'dismissed'];
export const STATUS_LABEL = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
  escalated: 'Escalated',
  dismissed: 'Dismissed',
};

/** Where a complaint came from: logged by Daniel, the site's form, or mail to the complaints address. */
export const SOURCES = ['admin', 'form', 'email'];

/** Business days Daniel has to acknowledge a complaint (docs/complaints.md). */
export const ACK_BUSINESS_DAYS = 2;

export const MAX_WHO = 120;
export const MAX_SUMMARY = 2000;
export const MAX_RESOLUTION = 4000;

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const text = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim();
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z'));

/** Today on Daniel's calendar, as YYYY-MM-DD. */
export function today(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

/** The day an acknowledgment is due: two business days after the day it came in, weekends skipped. */
export function ackDue(receivedOn, days = ACK_BUSINESS_DAYS) {
  // Noon UTC, so no time zone can move the day.
  const day = new Date(receivedOn + 'T12:00:00Z');
  let left = days;
  while (left > 0) {
    day.setUTCDate(day.getUTCDate() + 1);
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return day.toISOString().slice(0, 10);
}

/**
 * Open, nobody has acknowledged it, and past the day that was due. Takes a row shaped by
 * complaintFromRow (receivedOn, acknowledgedOn) or a raw database row (received_on, acknowledged_on).
 */
export function isLate(complaint, onDay) {
  const receivedOn = complaint.receivedOn ?? complaint.received_on;
  const acknowledgedOn = complaint.acknowledgedOn ?? complaint.acknowledged_on ?? null;
  return complaint.status === 'open' && !acknowledgedOn && onDay > ackDue(receivedOn);
}

/** A new complaint from the form: who, what, how it came in, and the day (today if not given). */
export function cleanComplaint(body, now = new Date()) {
  const who = oneLine(body?.who);
  const summary = text(body?.summary);
  if (!who) return { error: 'Say who the complaint is from.' };
  if (who.length > MAX_WHO) return { error: `Keep the name under ${MAX_WHO} characters.` };
  if (!summary) return { error: 'Say what the complaint is.' };
  if (summary.length > MAX_SUMMARY) return { error: `Keep the summary under ${MAX_SUMMARY} characters.` };
  const receivedOn = body?.receivedOn ? String(body.receivedOn) : today(now);
  if (!isDay(receivedOn)) return { error: 'The day it came in should be a date.' };
  if (receivedOn > today(now)) return { error: 'The day it came in can’t be in the future.' };
  const projectId = body?.projectId ? String(body.projectId) : null;
  return {
    complaint: {
      who,
      summary,
      channel: CHANNELS.includes(body?.channel) ? body.channel : 'other',
      receivedOn,
      projectId,
    },
  };
}

/**
 * Daniel's change to a complaint: its status, the resolution, or the summary. Returns the columns to
 * set. Moving to acknowledged stamps the day it was acknowledged, and moving to resolved or escalated
 * stamps the day it was settled, each only the first time, so the record shows when it happened.
 */
export function complaintChange(found, body, now = new Date()) {
  const set = {};
  const day = today(now);
  if (body?.status !== undefined) {
    if (!STATUSES.includes(body.status)) return { error: 'That isn’t a status.' };
    set.status = body.status;
    // Dismissing spam isn't acknowledging anyone.
    if (body.status !== 'open' && body.status !== 'dismissed' && !found.acknowledged_on) set.acknowledged_on = day;
    const settled = body.status === 'resolved' || body.status === 'escalated' || body.status === 'dismissed';
    if (settled && !found.resolved_on) set.resolved_on = day;
    if (body.status === 'open' || body.status === 'acknowledged') set.resolved_on = null;
  }
  if (body?.resolution !== undefined) {
    const resolution = text(body.resolution);
    if (resolution.length > MAX_RESOLUTION) return { error: `Keep it under ${MAX_RESOLUTION} characters.` };
    set.resolution = resolution || null;
  }
  if (body?.summary !== undefined) {
    const summary = text(body.summary);
    if (!summary) return { error: 'Say what the complaint is.' };
    if (summary.length > MAX_SUMMARY) return { error: `Keep the summary under ${MAX_SUMMARY} characters.` };
    set.summary = summary;
  }
  if (!Object.keys(set).length) return { error: 'Nothing to change.' };
  set.updated_at = now.toISOString();
  return { set };
}

/** A row as the page reads it. */
export function complaintFromRow(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    business: row.business ?? null,
    who: row.who,
    email: row.email ?? null,
    phone: row.phone ?? null,
    source: row.source ?? 'admin',
    channel: row.channel,
    summary: row.summary,
    receivedOn: row.received_on,
    ackDue: ackDue(row.received_on),
    status: row.status,
    acknowledgedOn: row.acknowledged_on,
    resolvedOn: row.resolved_on,
    resolution: row.resolution,
    updatedAt: row.updated_at,
  };
}

/** Said when the table isn't there yet (the migration hasn't been run). */
export const NOT_READY = 'The complaints log isn’t ready yet: migration 0030_complaints.sql hasn’t been run on the database.';

/** Every complaint, open ones first, then the newest; and the projects one can be tied to. */
export async function complaintLog(env, now = new Date()) {
  const rows = await env.INTAKE.prepare(`
    SELECT c.*, json_extract(p.answers, '$.businessName') AS business
    FROM complaints c LEFT JOIN projects p ON p.id = c.project_id
    ORDER BY c.status IN ('resolved', 'escalated', 'dismissed'), c.received_on DESC, c.id DESC LIMIT 1000`).all();
  const projects = await env.INTAKE.prepare(`
    SELECT id, json_extract(answers, '$.businessName') AS business, json_extract(answers, '$.contactName') AS contact
    FROM projects ORDER BY updated_at DESC LIMIT 500`).all();
  const onDay = today(now);
  const complaints = rows.results.map(complaintFromRow).map((c) => ({ ...c, late: isLate(c, onDay) }));
  return {
    complaints,
    projects: projects.results.map((p) => ({ id: p.id, name: [p.business, p.contact].filter(Boolean).join(' · ') || p.id })),
    today: onDay,
  };
}

// ---- complaints that come in on their own (2026-12-10) ----

export const MAX_EMAIL = 200;
export const MAX_PHONE = 40;
const looksLikeEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/**
 * A complaint from the public form at /complaints: name, email, what's wrong, and optionally a
 * phone number and the business or website it's about. The business goes in front of the summary,
 * so the log reads as one sentence.
 */
export function cleanFormComplaint(fields, now = new Date()) {
  const name = oneLine(fields?.name).slice(0, MAX_WHO);
  const email = oneLine(fields?.email).slice(0, MAX_EMAIL);
  const phone = oneLine(fields?.phone).slice(0, MAX_PHONE);
  const about = oneLine(fields?.about).slice(0, 200);
  const message = text(fields?.message).slice(0, MAX_SUMMARY);
  if (!name) return { error: 'name' };
  if (!looksLikeEmail(email)) return { error: 'email' };
  if (!message) return { error: 'message' };
  const summary = about ? `About ${about}: ${message}` : message;
  return {
    complaint: {
      who: name,
      email,
      phone: phone || null,
      summary: summary.slice(0, MAX_SUMMARY),
      channel: 'form',
      source: 'form',
      receivedOn: today(now),
      projectId: null,
    },
  };
}

/**
 * A complaint that arrived as mail to the complaints address, as workers/complaints-mail hands it
 * over: the sender's name and address from the From header, the subject and the plain text.
 */
export function cleanMailComplaint(body, now = new Date()) {
  const email = oneLine(body?.email).slice(0, MAX_EMAIL);
  const name = oneLine(body?.name).slice(0, MAX_WHO);
  const subject = oneLine(body?.subject).slice(0, 200);
  const message = text(tidyMailText(body?.text));
  if (!looksLikeEmail(email)) return { error: 'The sender’s address is missing.' };
  const parts = [subject, message].filter(Boolean);
  if (!parts.length) return { error: 'The message is empty.' };
  return {
    complaint: {
      who: name || email,
      email,
      phone: null,
      summary: parts.join('\n\n').slice(0, MAX_SUMMARY),
      channel: 'email',
      source: 'email',
      receivedOn: today(now),
      projectId: null,
    },
  };
}

/** Writes a complaint that came in on its own, and returns its id. */
export async function fileComplaint(env, complaint, now = new Date()) {
  const at = now.toISOString();
  const made = await env.INTAKE.prepare('INSERT INTO complaints (project_id, who, email, phone, source, channel, summary, received_on, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(complaint.projectId, complaint.who, complaint.email, complaint.phone, complaint.source, complaint.channel, complaint.summary, complaint.receivedOn, 'open', at, at).run();
  return made.meta?.last_row_id ?? null;
}

/** The receipt a form complaint gets by email: it counts as the acknowledgment the process promises. */
export function receiptEmail(complaint) {
  const firstName = complaint.who.split(' ')[0];
  return {
    subject: 'I got your message',
    text: [
      `Hi ${firstName},`,
      '',
      'Thanks for telling me. Your message is in my complaints log, and I read every one myself. I’ll get back to you within two business days, usually sooner, with what I’m going to do about it.',
      '',
      'If something on your site is broken right now, reply to this email and say so, and I’ll look at that first.',
      '',
      'Here’s what you sent:',
      '',
      complaint.summary,
      '',
      'Daniel Ecker',
      'Steadfast Code',
    ].join('\n'),
  };
}

/** Stamps the day the receipt went out, as the acknowledgment. */
export async function markReceiptSent(env, id, now = new Date()) {
  await env.INTAKE.prepare('UPDATE complaints SET acknowledged_on = ?, updated_at = ? WHERE id = ? AND acknowledged_on IS NULL')
    .bind(today(now), now.toISOString(), id).run();
}

/**
 * Proton's "confirm forwarding" mail (2026-12-10). Forwarding complaints@ to the Worker's address
 * only starts once someone opens the link Proton mails to that address, which lands here. It isn't
 * a complaint: the inbound route sends Daniel a notification whose link is the confirmation instead
 * of filing it. Returns the link, or null for any other mail.
 */
export function forwardingConfirmationLink(mail) {
  const sender = String(mail?.email ?? '').toLowerCase();
  // Proton sends from subdomains too (no-reply@mail.proton.me sent the real one), so any of them.
  const fromProton = /@([a-z0-9-]+\.)*(proton\.me|protonmail\.com|pm\.me|protonmail\.ch)$/.test(sender);
  if (!fromProton) return null;
  const words = `${mail?.subject ?? ''}\n${mail?.text ?? ''}`;
  if (!/forward/i.test(words)) return null;
  const links = String(mail?.text ?? '').match(/https:\/\/[^\s)"'<>]+/g) ?? [];
  // The confirmation link is Proton's own; skip links to help pages and the like elsewhere.
  const link = links.find((url) => /^https:\/\/([a-z0-9-]+\.)*proton\.me\//i.test(url) && /forward|confirm|verify|token/i.test(url))
    ?? links.find((url) => /^https:\/\/([a-z0-9-]+\.)*proton\.me\//i.test(url));
  return link ?? null;
}
