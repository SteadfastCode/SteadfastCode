// GET /api/admin/complaints: the whole complaints log (server/complaints.js), with the projects one
// can be tied to. POST /api/admin/complaints { who, summary, channel?, receivedOn?, projectId? }:
// log a new one.
import { json } from '../_middleware.js';
import { cleanComplaint, complaintLog, NOT_READY } from '../../../../server/complaints.js';

export async function onRequestGet({ env }) {
  try {
    return json(await complaintLog(env));
  } catch {
    return json({ error: NOT_READY }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  const cleaned = cleanComplaint(await request.json().catch(() => null));
  if (cleaned.error) return json({ error: cleaned.error }, 400);
  const c = cleaned.complaint;
  if (c.projectId) {
    const project = await env.INTAKE.prepare('SELECT id FROM projects WHERE id = ?').bind(c.projectId).first();
    if (!project) return json({ error: 'That project isn’t on the intake.' }, 400);
  }
  const now = new Date().toISOString();
  try {
    await env.INTAKE.prepare('INSERT INTO complaints (project_id, who, channel, summary, received_on, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(c.projectId, c.who, c.channel, c.summary, c.receivedOn, 'open', now, now).run();
  } catch {
    return json({ error: NOT_READY }, 503);
  }
  return json(await complaintLog(env), 201);
}
