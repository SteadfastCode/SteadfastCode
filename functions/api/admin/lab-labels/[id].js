// One label in the lab's library (server/lab.js, migration 0026).
// PATCH  /api/admin/lab-labels/:id { text?, tone?, sort? }: its words, colour or place. Its id stays,
//        so every test wearing it shows the new words the next time a lab page opens.
// DELETE /api/admin/lab-labels/:id: gone from the library. A test that wore it goes back to the
//        label its build gave it (mergeTest), and the lab page shows that one.
import { json } from '../_middleware.js';
import { loadLabels, checkLabel } from '../../../../server/lab.js';

const NEEDS_MIGRATION = 'The label library needs migration 0026 on the database first.';

export async function onRequestPatch({ request, env, params }) {
  const { labels, missing } = await loadLabels(env);
  if (missing) return json({ error: NEEDS_MIGRATION }, 503);
  if (!labels.some((l) => l.id === params.id)) return json({ error: 'No such label.' }, 404);
  const change = checkLabel(await request.json().catch(() => null), { partial: true });
  if (change.error) return json({ error: change.error }, 400);
  if (change.text && labels.some((l) => l.id !== params.id && l.text.toLowerCase() === change.text.toLowerCase())) return json({ error: 'There’s already a label with those words.' }, 409);
  const sets = Object.keys(change).map((key) => `${key} = ?`).join(', ');
  await env.INTAKE.prepare(`UPDATE lab_labels SET ${sets} WHERE id = ?`).bind(...Object.values(change), params.id).run();
  return json({ labels: (await loadLabels(env)).labels });
}

export async function onRequestDelete({ env, params }) {
  const { labels, missing } = await loadLabels(env);
  if (missing) return json({ error: NEEDS_MIGRATION }, 503);
  if (!labels.some((l) => l.id === params.id)) return json({ error: 'No such label.' }, 404);
  if (labels.length === 1) return json({ error: 'Keep at least one label.' }, 409);
  await env.INTAKE.prepare('DELETE FROM lab_labels WHERE id = ?').bind(params.id).run();
  return json({ labels: (await loadLabels(env)).labels });
}
