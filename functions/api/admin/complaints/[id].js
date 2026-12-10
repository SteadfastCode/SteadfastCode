// PATCH /api/admin/complaints/:id { status?, resolution?, summary? }: move a complaint along, or
// write down how it was settled (server/complaints.js). Sends the whole log back.
import { json } from '../_middleware.js';
import { complaintChange, complaintLog } from '../../../../server/complaints.js';

export async function onRequestPatch({ request, env, params }) {
  const found = await env.INTAKE.prepare('SELECT * FROM complaints WHERE id = ?').bind(Number(params.id)).first().catch(() => null);
  if (!found) return json({ error: 'That complaint isn’t in the log.' }, 404);
  const change = complaintChange(found, await request.json().catch(() => null));
  if (change.error) return json({ error: change.error }, 400);
  // Column names come from complaintChange, never from the request body.
  const columns = Object.keys(change.set);
  await env.INTAKE.prepare(`UPDATE complaints SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`)
    .bind(...columns.map((column) => change.set[column]), found.id).run();
  return json(await complaintLog(env));
}
