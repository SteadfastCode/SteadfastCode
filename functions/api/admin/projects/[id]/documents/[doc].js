// GET /api/admin/projects/:id/documents/:doc: a document with its body and its earlier versions.
// PATCH: tick a line, answer a question, save new words, share or unshare it, or put an earlier version back.
// DELETE: take it off the project. The rules are server/documents.js.
import { json } from '../../../_middleware.js';
import { readDocument, changeDocument, removeDocument, listDocuments } from '../../../../../../server/documents.js';

const MISSING = 'That document isn’t on this project.';

export async function onRequestGet({ env, params }) {
  const found = await readDocument(env, params.id, params.doc, 'daniel');
  return found ? json(found) : json({ error: MISSING }, 404);
}

export async function onRequestPatch({ request, env, params }) {
  const project = await env.INTAKE.prepare('SELECT id, answers FROM projects WHERE id = ?').bind(params.id).first();
  if (!project) return json({ error: 'No such project.' }, 404);
  const result = await changeDocument(env, project, params.doc, await request.json().catch(() => null), { side: 'daniel', who: 'Daniel' });
  if (result.error) return json({ error: result.error }, result.status);
  return json({ ...result, documents: await listDocuments(env, project.id, 'daniel') });
}

export async function onRequestDelete({ env, params }) {
  if (!(await removeDocument(env, params.id, params.doc))) return json({ error: MISSING }, 404);
  return json({ documents: await listDocuments(env, params.id, 'daniel') });
}
