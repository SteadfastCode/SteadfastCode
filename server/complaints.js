// The complaints log (2026-12-10, migrations/0030_complaints.sql): the rules, kept pure for the
// tests. The process these follow is docs/complaints.md. A complaint moves along:
//
//   open → acknowledged → resolved
//                       → escalated (handed to the insurer or a lawyer: a claim, or a threat of one)
//
// Daniel moves it, on /admin/complaints. The promise in the process is an answer within two
// business days, so a complaint still open after that is late, and the page says so.

export const CHANNELS = ['email', 'phone', 'message', 'in-person', 'review', 'other'];
export const CHANNEL_LABEL = {
  email: 'Email',
  phone: 'Phone',
  message: 'Client message',
  'in-person': 'In person',
  review: 'Online review',
  other: 'Other',
};

export const STATUSES = ['open', 'acknowledged', 'resolved', 'escalated'];
export const STATUS_LABEL = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
  escalated: 'Escalated',
};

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

/** Still open past the day its acknowledgment was due. */
export function isLate(complaint, onDay) {
  return complaint.status === 'open' && onDay > ackDue(complaint.receivedOn);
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
    if (body.status !== 'open' && !found.acknowledged_on) set.acknowledged_on = day;
    if ((body.status === 'resolved' || body.status === 'escalated') && !found.resolved_on) set.resolved_on = day;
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
    ORDER BY c.status IN ('resolved', 'escalated'), c.received_on DESC, c.id DESC LIMIT 1000`).all();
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
