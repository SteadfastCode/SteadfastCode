// POST /api/admin/projects/:id/documents { title, body? }: start a shared document, as a draft only
// Daniel sees (server/documents.js). The list itself comes with the project.
import { json } from '../../../_middleware.js';
import { addDocument, listDocuments } from '../../../../../../server/documents.js';

export async function onRequestPost({ request, env, params }) {
  const project = await env.INTAKE.prepare('SELECT id FROM projects WHERE id = ?').bind(params.id).first();
  if (!project) return json({ error: 'No such project.' }, 404);
  const added = await addDocument(env, project.id, await request.json().catch(() => null));
  if (added.error) return json({ error: added.error }, added.status);
  return json({ id: added.id, documents: await listDocuments(env, project.id, 'daniel') }, 201);
}
