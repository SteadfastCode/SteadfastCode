// GET /api/client/documents/:doc: a document Daniel has shared on this project, with its body.
// PATCH /api/client/documents/:doc: { tick } ticks a line, { answer } answers a question,
// { body, version } saves new words
// (server/documents.js). The list itself comes with the project.
import { json } from '../_middleware.js';
import { readDocument, changeDocument, listDocuments } from '../../../../server/documents.js';
import { clientName } from '../project.js';

export async function onRequestGet({ env, data, params }) {
  const found = await readDocument(env, data.project.id, params.doc, 'client');
  return found ? json(found) : json({ error: 'That document isn’t on your project.' }, 404);
}

export async function onRequestPatch({ request, env, data, params }) {
  const who = data.person?.name || clientName(JSON.parse(data.project.answers));
  const result = await changeDocument(env, data.project, params.doc, await request.json().catch(() => null), { side: 'client', who });
  if (result.error) return json({ error: result.error }, result.status);
  return json({ ...result, documents: await listDocuments(env, data.project.id, 'client') });
}
