// The people on a client's side of a project (2026-12-03, migration 0028).
//
// A project's shared link opens on "Who's here?" when the project lists people. Choosing a name
// leads to that person's own link (client_links.person_id), which they can bookmark; from then on
// the portal knows who is there, and their messages and lab feedback carry their name. It is a
// name tag, not a login: any link to a project can become any of its people, and keeping the
// links private is on the client.
//
// Roles: 'member', or 'admin', who may add people from the client side. Daniel adds, renames and
// removes anyone from the Client links card on /admin.
//
// Feedback from a lab page (a different address, so it can't send a link's token as the portal
// does) carries a pass instead: the link's id and an expiry, signed. "Open the lab" on the portal
// hands it over.

import { newToken, hashToken, sealToken, openToken, LINK_DAYS } from './client.js';

export const ROLES = ['member', 'admin'];
const MAX_NAME = 60;
const MAX_EMAIL = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** More than this is not a team sharing a link any more. */
export const MAX_PEOPLE = 30;

/**
 * A person as typed into a form: a name, perhaps an email, perhaps a role. `partial` is for a
 * change, where only what was sent is checked. Returns { person } or { error }.
 */
export function checkPerson(body, { partial = false, mayChooseRole = false } = {}) {
  const person = {};
  if (body?.name !== undefined || !partial) {
    const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
    if (!name) return { error: 'Type a name.' };
    if (name.length > MAX_NAME) return { error: `Keep the name under ${MAX_NAME} characters.` };
    person.name = name;
  }
  if (body?.email !== undefined) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email && (!EMAIL.test(email) || email.length > MAX_EMAIL)) return { error: 'That email address doesn’t look right.' };
    person.email = email || null;
  }
  if (body?.role !== undefined && mayChooseRole) {
    if (!ROLES.includes(body.role)) return { error: 'A role is member or admin.' };
    person.role = body.role;
  }
  return { person };
}

/** A project's people, oldest first. Before migration 0028 there is no table: nobody. */
export async function listPeople(env, projectId) {
  try {
    const { results } = await env.INTAKE.prepare('SELECT id, name, email, role, created_at FROM people WHERE project_id = ? AND removed_at IS NULL ORDER BY created_at, name').bind(projectId).all();
    return results;
  } catch (error) {
    if (/no such table/i.test(error.message)) return [];
    throw error;
  }
}

/** One person on a project who hasn't been removed, or null. */
export async function findPerson(env, projectId, personId) {
  if (!personId) return null;
  try {
    return await env.INTAKE.prepare('SELECT id, project_id, name, email, role FROM people WHERE id = ? AND project_id = ? AND removed_at IS NULL').bind(personId, projectId).first();
  } catch (error) {
    if (/no such table/i.test(error.message)) return null;
    throw error;
  }
}

export async function addPerson(env, projectId, person) {
  const id = crypto.randomUUID();
  await env.INTAKE.prepare('INSERT INTO people (id, project_id, name, email, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, projectId, person.name, person.email ?? null, person.role ?? 'member', new Date().toISOString()).run();
  return id;
}

/** Changes only the columns given (name, email, role). */
export async function changePerson(env, projectId, personId, change) {
  const columns = Object.keys(change).filter((column) => ['name', 'email', 'role'].includes(column));
  if (!columns.length) return;
  await env.INTAKE.prepare(`UPDATE people SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ? AND project_id = ?`)
    .bind(...columns.map((column) => change[column]), personId, projectId).run();
}

/** Takes a person off the project and turns their own links off. Their messages keep their name. */
export async function removePerson(env, projectId, personId) {
  const now = new Date().toISOString();
  await env.INTAKE.batch([
    env.INTAKE.prepare('UPDATE people SET removed_at = ? WHERE id = ? AND project_id = ?').bind(now, personId, projectId),
    env.INTAKE.prepare('UPDATE client_links SET revoked_at = ? WHERE project_id = ? AND person_id = ? AND revoked_at IS NULL').bind(now, projectId, personId),
  ]);
}

/**
 * A person's own link: the newest one that still works, or a new one. The same person choosing
 * their name on two devices lands on the same link. Returns its token and its id.
 */
async function linkForPerson(env, projectId, personId, now = new Date()) {
  const live = await env.INTAKE.prepare('SELECT id, token_enc FROM client_links WHERE project_id = ? AND person_id = ? AND revoked_at IS NULL AND expires_at > ? AND token_enc IS NOT NULL ORDER BY created_at DESC LIMIT 1')
    .bind(projectId, personId, now.toISOString()).first();
  const kept = live ? await openToken(env, live.token_enc) : null;
  if (kept) return { token: kept, id: live.id };
  const token = newToken();
  const id = crypto.randomUUID();
  await env.INTAKE.prepare('INSERT INTO client_links (id, project_id, person_id, token_hash, token_enc, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, projectId, personId, await hashToken(token), await sealToken(env, token), now.toISOString(), new Date(now.getTime() + LINK_DAYS * 86400_000).toISOString()).run();
  return { token, id };
}

export const tokenForPerson = async (env, projectId, personId, now = new Date()) => (await linkForPerson(env, projectId, personId, now)).token;

/** A lab address that can send feedback as the link the pass is for; null without a lab or a key. */
export async function labUrlFor(env, labUrl, linkId) {
  const pass = labUrl && linkId ? await signLabPass(env, linkId) : null;
  return pass ? `${String(labUrl).replace(/#.*$/, '')}#fb=${pass}` : null;
}

/**
 * The people as Daniel sees them on the Client links card: each with their own page's address and,
 * when the project has a lab, a lab address that sends feedback as them. Both can be pasted
 * straight into a chat. A person who hasn't opened their page yet gets their link made here.
 */
export async function peopleForDaniel(env, projectId, labUrl, origin = 'https://steadfastcode.tech') {
  const people = [];
  for (const person of await listPeople(env, projectId)) {
    // Without LINK_KEY a link can't be kept to show again, so none is made just to be looked at.
    const link = env.LINK_KEY ? await linkForPerson(env, projectId, person.id) : null;
    people.push({
      id: person.id,
      name: person.name,
      email: person.email,
      role: person.role,
      url: link ? `${origin}/client#${link.token}` : null,
      labUrl: link ? await labUrlFor(env, labUrl, link.id) : null,
    });
  }
  return people;
}

// ---- The pass a lab page sends feedback with ----
// `${linkId}.${exp}.${hmac}`: which link the visitor opened the lab from, until when, signed under a
// key derived from LINK_KEY. It can only send feedback as that link; it opens nothing.
export const LAB_PASS_DAYS = 30;

async function labKey(env) {
  if (!env.LINK_KEY) return null;
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lab-feedback:' + env.LINK_KEY));
  return crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const hexOf = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export async function signLabPass(env, linkId, now = Date.now()) {
  const key = await labKey(env);
  if (!key) return null;
  // Counted from the end of today (UTC), so a pass made twice in a day is the same pass: Daniel's
  // card shows a lab address with one in it, and it mustn't change under a copy every two seconds.
  const exp = (Math.floor(now / 86400_000) + 1 + LAB_PASS_DAYS) * 86400;
  return `${linkId}.${exp}.${hexOf(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${linkId}.${exp}`)))}`;
}

/** The link id a pass was signed for, or null when it is forged, malformed or run out. */
export async function readLabPass(env, pass, now = Date.now()) {
  const [linkId, exp, signature] = String(pass ?? '').split('.');
  if (!/^[0-9a-f-]{36}$/.test(linkId || '') || !/^\d{1,12}$/.test(exp || '') || !/^[0-9a-f]{64}$/.test(signature || '')) return null;
  if (Number(exp) < now / 1000) return null;
  const key = await labKey(env);
  if (!key) return null;
  const good = await crypto.subtle.verify('HMAC', key, Uint8Array.from(signature.match(/../g), (hex) => parseInt(hex, 16)), new TextEncoder().encode(`${linkId}.${exp}`));
  return good ? linkId : null;
}

/** Where feedback came from, as the lab page named itself: a short plain line, or null. */
export function cleanOrigin(value) {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return text ? text.slice(0, 80) : null;
}
