// Feedback from a client's lab page (2026-12-03). The lab lives on its own address, so it can't use
// /api/client (which writes only from this site). It sends the same thing that opens the client's
// page: their link's token, which the lab's address carries as #fb=… (one ID for a person's page and
// their lab; server/people.js). Here that token can do nothing but this.
//
// GET  /api/lab/feedback?pass=…: who feedback would be sent as: { name }, or 401.
// POST /api/lab/feedback { pass, body, origin }: the feedback, into the project's messages, marked
//      as feedback with the page it came from. The box tells Daniel as it does for any message.
//
// Open to any origin (the token is the permission), and it never says anything about a project to
// someone without one.
import { hashToken } from '../../../server/client.js';
import { findPerson, cleanOrigin } from '../../../server/people.js';
import { cleanMessage, addMessage } from '../../../server/messages.js';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' };
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
const NO_PASS = 'Open the lab from your project page to send feedback.';


/** The link a token opens, its project and its person, or null when any of them is gone. */
async function whoSent(env, token) {
  if (!env.INTAKE || typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const link = await env.INTAKE.prepare('SELECT id, project_id, person_id, revoked_at, expires_at FROM client_links WHERE token_hash = ?').bind(await hashToken(token)).first();
  if (!link || link.revoked_at || link.expires_at < new Date().toISOString()) return null;
  const project = await env.INTAKE.prepare('SELECT id, answers, status FROM projects WHERE id = ?').bind(link.project_id).first();
  if (!project || project.status === 'closed') return null;
  const person = await findPerson(env, project.id, link.person_id);
  // A link that was one person's, whose person has since been removed, sends nothing.
  if (link.person_id && !person) return null;
  const name = person?.name || (JSON.parse(project.answers).contactName || '').trim();
  return { project, person, name };
}

export const onRequestOptions = () => new Response(null, { status: 204, headers: CORS });

export async function onRequestGet({ request, env }) {
  const who = await whoSent(env, new URL(request.url).searchParams.get('pass'));
  if (!who) return answer({ error: NO_PASS }, 401);
  return answer({ name: who.name || null });
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  const who = await whoSent(env, body?.pass);
  if (!who) return answer({ error: NO_PASS }, 401);
  const message = cleanMessage(body);
  if (message.error) return answer({ error: message.error.replace('a message', 'your feedback') }, 400);
  await addMessage(env, who.project.id, 'client', who.name, message.text, { personId: who.person?.id ?? null, kind: 'feedback', origin: cleanOrigin(body?.origin) });
  return answer({ ok: true, name: who.name || null }, 201);
}
