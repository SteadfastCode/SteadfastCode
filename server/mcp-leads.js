// The leads half of the MCP endpoint (2026-12-26, SCS-010): the first part of the admin tools a
// chat session can reach, because the board at /admin/leads sits behind Cloudflare Access and a
// session cannot sign in there. Later parts — the inbox, projects and documents, care, usage —
// are their own items; nothing here reads or writes any of them.
//
// Seven tools, three of them reads. There is deliberately no delete tool and nothing that sends
// mail or a message: a wrong call here should cost a line in a log, never a lead or an email to a
// stranger. Deleting a lead and writing to anyone stay on the board, where Daniel is looking at it.
//
// The rules come from server/leads.js, the same module the board's own routes use, and the two
// read helpers come from those routes — so a lead reads the same way through a tool as it does on
// the page, and a status moved by a tool follows the same ladder as one moved by a button.

import { leadFromRow, cleanPatch, cleanTouch, newLead, insertStatement, updateStatement, sameName, ACTIVE, KINDS, STATUSES, STATUS_LABEL, SITE_STATES, TOUCH_KINDS, TOUCH_LABEL, TIERS } from './leads.js';
import { board } from '../functions/api/admin/leads/index.js';
import { leadView } from '../functions/api/admin/leads/[id]/index.js';
import { READ, WRITE, toolText, toolProblem } from './mcp.js';

const LIST_LIMIT = 50;
const LIST_MAX = 200;
/** A touch logged by a tool says so: the board shows any `who` that is not Daniel beside the line. */
const WHO = 'mcp';

// ---------------------------------------------------------------- matching

/** A website as the thing it identifies: the host, without the scheme, the www or the path. */
export function sameSite(value) {
  let v = String(value ?? '').trim().toLowerCase();
  if (!v) return '';
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  v = v.split(/[/?#]/)[0];
  v = v.replace(/^www\./, '');
  return v;
}

/** A phone as its last ten digits, so (717) 555-0100 and 7175550100 are one number. */
export function samePhone(value) {
  const digits = String(value ?? '').replace(/\D+/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/**
 * The leads already on the board that look like this one. Three ways to be the same business: the
 * name (the board's own loose match, letters and digits only), the website's host, or the phone.
 * A near-miss is better than a silent second row — the point of the check is that a chat session
 * adding leads from a list cannot quietly double the board.
 */
export function duplicatesOf(candidate, leads) {
  const name = sameName(candidate.business);
  const site = sameSite(candidate.website);
  const phone = samePhone(candidate.phone);
  const found = [];
  for (const lead of leads) {
    const matchedOn = [];
    if (name && sameName(lead.business) === name) matchedOn.push('business name');
    if (site && sameSite(lead.website) === site) matchedOn.push('website');
    if (phone && samePhone(lead.phone) === phone) matchedOn.push('phone');
    if (matchedOn.length) found.push({ id: lead.id, business: lead.business, status: lead.status, matchedOn });
  }
  return found;
}

// ---------------------------------------------------------------- dates

/** Today where Daniel is, not where the server is: a follow-up due "today" means his day. */
export function today(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * When a touch happened. A bare date becomes noon UTC, which is still the same day read in any
 * American timezone, so "I called them on the 3rd" does not show up as the 2nd. A full timestamp
 * is taken as given. A date more than a day ahead is a typo, not a plan, and is refused.
 */
export function whenHappened(at, now = new Date()) {
  if (at == null || at === '') return { at: now.toISOString() };
  const text = String(at).trim();
  const when = DATE_RE.test(text) ? new Date(`${text}T12:00:00.000Z`) : new Date(text);
  if (Number.isNaN(when.getTime())) return { problem: `at must be a date like 2026-12-20 or a timestamp, not "${text}".` };
  if (when.getTime() > now.getTime() + 86_400_000) return { problem: 'at is in the future; log what happened, not what is planned (use steadfast_set_lead_followup for that).' };
  return { at: when.toISOString() };
}

// ---------------------------------------------------------------- shapes

/** A lead as a list sends it: everything the next decision needs, without the long prose. */
export function summary(lead) {
  return {
    id: lead.id,
    kind: lead.kind,
    business: lead.business,
    contact: lead.contact,
    role: lead.role,
    email: lead.email,
    phone: lead.phone,
    town: lead.town,
    category: lead.category,
    website: lead.website,
    siteState: lead.siteState,
    fit: lead.fit,
    status: lead.status,
    nextStep: lead.nextStep,
    nextAt: lead.nextAt,
    lastContact: lead.lastTouch ? { at: lead.lastTouch.at, kind: lead.lastTouch.kind, text: lead.lastTouch.text } : null,
    projects: (lead.projects ?? []).map((p) => p.id),
    updatedAt: lead.updatedAt,
  };
}

const find = (env, id) => env.INTAKE.prepare('SELECT * FROM leads WHERE id = ?').bind(String(id)).first();

const loose = (haystack, needle) => String(haystack ?? '').toLowerCase().includes(String(needle).trim().toLowerCase());

/** The statuses an argument asks for: a list, a comma-separated string, `active`, or `all`. */
export function statusesAsked(value) {
  if (value == null || value === '') return null;
  const names = (Array.isArray(value) ? value : String(value).split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  if (!names.length) return null;
  if (names.includes('all')) return null;
  const out = [];
  const unknown = [];
  for (const name of names) {
    if (name === 'active') out.push(...ACTIVE);
    else if (STATUSES.includes(name)) out.push(name);
    else unknown.push(name);
  }
  return { statuses: [...new Set(out)], unknown };
}

/** Every lead on the board, through the page's own query, filtered here where it reads plainly. */
async function filtered(env, args) {
  const { leads } = await board(env);
  const asked = statusesAsked(args.status);
  if (asked?.unknown.length) return { problem: `status must be one of ${STATUSES.join(', ')}, or active, or all — not ${asked.unknown.join(', ')}.` };
  const out = leads.filter((lead) => {
    if (asked && !asked.statuses.includes(lead.status)) return false;
    if (args.kind && lead.kind !== args.kind) return false;
    if (args.town && !loose(lead.town, args.town)) return false;
    if (args.category && !loose(lead.category, args.category)) return false;
    if (args.lastContactSince && !(lead.lastTouch?.at >= args.lastContactSince)) return false;
    if (args.lastContactBefore && lead.lastTouch?.at >= args.lastContactBefore) return false;
    if (args.query) {
      const q = String(args.query).trim().toLowerCase();
      const digits = q.replace(/\D+/g, '');
      const hay = [lead.business, lead.contact, lead.email, lead.town, lead.category, lead.website, lead.why, lead.message, lead.nextStep].join(' ').toLowerCase();
      const phoneHit = digits.length >= 7 && String(lead.phone ?? '').replace(/\D+/g, '').includes(digits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    return true;
  });
  return { leads: out };
}

const capped = (limit) => Math.min(Math.max(Number.isFinite(limit) ? Math.trunc(limit) : LIST_LIMIT, 1), LIST_MAX);

// ---------------------------------------------------------------- the tools

const STATUS_WORDS = STATUSES.join(', ');

export const leadTools = [
  {
    name: 'steadfast_list_leads',
    title: 'List leads',
    grant: READ,
    idempotent: true,
    description:
      'The outreach board at /admin/leads: every lead Steadfast Code is working, newest change first. ' +
      'Filters are all optional and combine. Returns each lead with its status, next step and last contact, ' +
      'but not the long prose — steadfast_get_lead has the message and the whole log.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: `One status, several separated by commas, "active" for the ones still being worked (${ACTIVE.join(', ')}) or "all". Statuses: ${STATUS_WORDS}. Default: all.` },
        kind: { type: 'string', enum: KINDS, description: 'inbound (they came to us), prospect (we go to them) or partner (a chamber or referral source).' },
        town: { type: 'string', description: 'Matched loosely against the lead\'s town, e.g. "Lititz".' },
        category: { type: 'string', description: 'The trade or kind of business, matched loosely, e.g. "plumber", "church".' },
        query: { type: 'string', description: 'A word matched against the business, contact, email, town, category, website, notes and message, or a phone number matched on its digits.' },
        lastContactSince: { type: 'string', description: 'Only leads touched on or after this date (YYYY-MM-DD).' },
        lastContactBefore: { type: 'string', description: 'Only leads whose last touch is before this date (YYYY-MM-DD), never-touched leads included — the ones going cold.' },
        limit: { type: 'integer', minimum: 1, maximum: LIST_MAX, description: `How many to return, newest change first. Default ${LIST_LIMIT}.` },
      },
      additionalProperties: false,
    },
    async run(env, args) {
      const { leads, problem } = await filtered(env, args);
      if (problem) return toolProblem(problem);
      const limit = capped(args.limit);
      return toolText({ matched: leads.length, showing: Math.min(leads.length, limit), leads: leads.slice(0, limit).map(summary) });
    },
  },
  {
    name: 'steadfast_get_lead',
    title: 'Read one lead',
    grant: READ,
    idempotent: true,
    description: 'One lead in full — every field, what they wrote if they came through the contact form, the projects started from it, and its whole log of contacts and notes, newest first.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The lead id, from steadfast_list_leads.' } },
      required: ['id'],
      additionalProperties: false,
    },
    async run(env, args) {
      const row = await find(env, args.id);
      if (!row) return toolProblem(`No lead with id ${args.id}.`);
      const view = await leadView(env, row);
      return toolText({ lead: view.lead, touches: view.touches });
    },
  },
  {
    name: 'steadfast_leads_due',
    title: 'Leads due a follow-up',
    grant: READ,
    idempotent: true,
    description:
      'The leads with a follow-up date that has arrived, soonest first — what to do today. Only leads still being worked ' +
      `(${ACTIVE.join(', ')}); won, lost and on-hold leads are left out. With includeUndated, the active leads with no follow-up date at all are listed after them.`,
    inputSchema: {
      type: 'object',
      properties: {
        on: { type: 'string', description: 'The day to measure against (YYYY-MM-DD). Default: today in Lancaster County.' },
        includeUndated: { type: 'boolean', description: 'Also list active leads with no follow-up date set. Default false.' },
        limit: { type: 'integer', minimum: 1, maximum: LIST_MAX, description: `Default ${LIST_LIMIT}.` },
      },
      additionalProperties: false,
    },
    async run(env, args) {
      const on = args.on ? String(args.on).trim() : today();
      if (!DATE_RE.test(on)) return toolProblem(`on must be a date like ${today()}.`);
      const { leads } = await board(env);
      const active = leads.filter((lead) => ACTIVE.includes(lead.status));
      const due = active.filter((lead) => lead.nextAt && lead.nextAt <= on).sort((a, b) => a.nextAt.localeCompare(b.nextAt));
      const undated = args.includeUndated ? active.filter((lead) => !lead.nextAt) : [];
      const limit = capped(args.limit);
      return toolText({
        on,
        due: due.length,
        leads: due.slice(0, limit).map((lead) => ({ ...summary(lead), overdueBy: on === lead.nextAt ? 'today' : `${Math.round((Date.parse(on) - Date.parse(lead.nextAt)) / 86_400_000)} days` })),
        ...(args.includeUndated ? { undated: undated.length, noFollowUpSet: undated.slice(0, limit).map(summary) } : {}),
      });
    },
  },
  {
    name: 'steadfast_add_lead',
    title: 'Add a lead',
    grant: WRITE,
    description:
      'Put a business, church or nonprofit on the board as a prospect. Refuses, without writing anything, when a lead with the same ' +
      'business name, website or phone is already there, and names it — pass allowDuplicate only when it really is a second one.',
    inputSchema: {
      type: 'object',
      properties: {
        business: { type: 'string', description: 'The business, church or organization name. Required.' },
        contact: { type: 'string', description: 'The person to talk to.' },
        role: { type: 'string', description: 'Their role, e.g. "owner".' },
        email: { type: 'string', description: 'Their email address.' },
        phone: { type: 'string', description: 'Their phone number, written any way.' },
        website: { type: 'string', description: 'What they have today; a bare domain is given its https://.' },
        siteState: { type: 'string', enum: SITE_STATES, description: 'What that site is like: unknown, none, facebook, outdated, slow or fine.' },
        town: { type: 'string', description: 'The town they are in, e.g. "Lititz".' },
        category: { type: 'string', description: 'The trade or kind of business.' },
        kind: { type: 'string', enum: KINDS, description: 'Default prospect. Use partner for a chamber, network or referral source; a partner never becomes a project.' },
        fit: { type: 'string', enum: TIERS, description: 'Which website tier looks like the fit.' },
        source: { type: 'string', description: 'Where they came from, e.g. "Lititz chamber directory".' },
        why: { type: 'string', description: 'Why they are worth approaching.' },
        nextStep: { type: 'string', description: 'What to do next.' },
        nextAt: { type: 'string', description: 'When to do it (YYYY-MM-DD).' },
        notes: { type: 'string', description: 'A first note, logged against the lead.' },
        allowDuplicate: { type: 'boolean', description: 'Add it even though it looks like one already on the board. Default false.' },
      },
      required: ['business'],
      additionalProperties: false,
    },
    async run(env, args) {
      const { allowDuplicate, notes, ...fields } = args;
      const now = new Date().toISOString();
      const { lead, problems } = newLead(fields, { now });
      if (!lead) return toolProblem(problems.join(' '));
      const { leads } = await board(env);
      const duplicates = duplicatesOf(lead, leads);
      if (duplicates.length && !allowDuplicate) {
        const named = duplicates.map((d) => `${d.business} (${d.id}, ${d.status}; same ${d.matchedOn.join(' and ')})`).join('; ');
        return toolProblem(`Nothing was added: ${duplicates.length === 1 ? 'a lead is' : 'leads are'} already on the board — ${named}. Log a touch on that lead instead, or call again with allowDuplicate: true.`);
      }
      const insert = insertStatement(lead);
      const statements = [env.INTAKE.prepare(insert.sql).bind(...insert.params)];
      const note = typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 2000) : null;
      if (note) statements.push(env.INTAKE.prepare('INSERT INTO lead_touches (lead_id, at, kind, text, status, who) VALUES (?, ?, ?, ?, NULL, ?)').bind(lead.id, now, 'note', note, WHO));
      await env.INTAKE.batch(statements);
      return toolText({ added: summary({ ...lead, lastTouch: note ? { at: now, kind: 'note', text: note } : null }), ...(duplicates.length ? { addedDespite: duplicates } : {}) });
    },
  },
  {
    name: 'steadfast_set_lead_status',
    title: 'Move a lead',
    grant: WRITE,
    description: `Move a lead along the pipeline: ${STATUS_WORDS}. The change is logged against the lead, with the note if one is given. Won and lost are the ends of it; starting a project from a lead is still the board's own button.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The lead id.' },
        status: { type: 'string', enum: STATUSES, description: 'Where it stands now.' },
        note: { type: 'string', description: 'Why it moved, kept on the log line.' },
      },
      required: ['id', 'status'],
      additionalProperties: false,
    },
    async run(env, args) {
      const row = await find(env, args.id);
      if (!row) return toolProblem(`No lead with id ${args.id}.`);
      if (!STATUSES.includes(args.status)) return toolProblem(`status must be one of ${STATUS_WORDS}.`);
      const lead = leadFromRow(row);
      if (lead.status === args.status) return toolText({ unchanged: true, lead: summary(lead), why: `It is already ${STATUS_LABEL[args.status]}.` });
      const note = typeof args.note === 'string' ? args.note.trim().slice(0, 2000) : '';
      const now = new Date().toISOString();
      const update = updateStatement(row.id, { status: args.status }, now);
      const moved = `${STATUS_LABEL[lead.status]} → ${STATUS_LABEL[args.status]}`;
      await env.INTAKE.batch([
        env.INTAKE.prepare("INSERT INTO lead_touches (lead_id, at, kind, text, status, who) VALUES (?, ?, 'status', ?, ?, ?)").bind(row.id, now, note ? `${moved}: ${note}` : moved, args.status, WHO),
        env.INTAKE.prepare(update.sql).bind(...update.params),
      ]);
      return toolText({ moved, lead: summary(leadFromRow(await find(env, row.id))) });
    },
  },
  {
    name: 'steadfast_log_lead_touch',
    title: 'Log a contact or a note',
    grant: WRITE,
    description:
      'Write down what happened with a lead: an email, a call, a visit, a video audit, their reply, a meeting, or a plain note. ' +
      'Takes the day it happened, so something from last week lands on last week. A first email or call moves a new lead to Contacted on its own, ' +
      'a reply to Replied and a meeting to Meeting set, unless a status is given here.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The lead id.' },
        kind: { type: 'string', enum: TOUCH_KINDS.filter((k) => k !== 'project'), description: Object.entries(TOUCH_LABEL).filter(([k]) => k !== 'project').map(([k, l]) => `${k} (${l})`).join(', ') },
        text: { type: 'string', description: 'What happened, in your own words. Required for a note.' },
        at: { type: 'string', description: 'The day it happened (YYYY-MM-DD) or a full timestamp. Default: now. Never a future date.' },
        status: { type: 'string', enum: STATUSES, description: 'Where the lead stands after it, when the usual ladder is wrong.' },
        nextStep: { type: 'string', description: 'What to do next.' },
        nextAt: { type: 'string', description: 'When to do it (YYYY-MM-DD).' },
      },
      required: ['id', 'kind'],
      additionalProperties: false,
    },
    async run(env, args) {
      const row = await find(env, args.id);
      if (!row) return toolProblem(`No lead with id ${args.id}.`);
      const lead = leadFromRow(row);
      const { touch, patch, problems } = cleanTouch(args, lead);
      if (problems.length) return toolProblem(problems.join(' '));
      const when = whenHappened(args.at);
      if (when.problem) return toolProblem(when.problem);
      // `at` is when it happened; `updated_at` is when the row changed, which is now either way.
      const now = new Date().toISOString();
      const update = updateStatement(row.id, patch, now);
      await env.INTAKE.batch([
        env.INTAKE.prepare('INSERT INTO lead_touches (lead_id, at, kind, text, status, who) VALUES (?, ?, ?, ?, ?, ?)').bind(row.id, when.at, touch.kind, touch.text, touch.status, WHO),
        env.INTAKE.prepare(update.sql).bind(...update.params),
      ]);
      return toolText({ logged: { at: when.at, kind: touch.kind, text: touch.text }, lead: summary(leadFromRow(await find(env, row.id))) });
    },
  },
  {
    name: 'steadfast_set_lead_followup',
    title: 'Set the next follow-up',
    grant: WRITE,
    idempotent: true,
    description: 'What to do with this lead next and when, which is what steadfast_leads_due reads. Nothing is logged: a plan is not a contact. Pass an empty nextAt to clear the date.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The lead id.' },
        nextAt: { type: 'string', description: 'The day to come back to it (YYYY-MM-DD), or "" to clear it.' },
        nextStep: { type: 'string', description: 'What to do that day.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    async run(env, args) {
      const row = await find(env, args.id);
      if (!row) return toolProblem(`No lead with id ${args.id}.`);
      const asked = {};
      if ('nextAt' in args) asked.nextAt = args.nextAt;
      if ('nextStep' in args) asked.nextStep = args.nextStep;
      if (!Object.keys(asked).length) return toolProblem('Give nextAt, nextStep, or both.');
      const { patch, problems } = cleanPatch(asked);
      if (problems.length) return toolProblem(problems.join(' '));
      const now = new Date().toISOString();
      const update = updateStatement(row.id, patch, now);
      await env.INTAKE.prepare(update.sql).bind(...update.params).run();
      return toolText({ lead: summary(leadFromRow(await find(env, row.id))) });
    },
  },
];
