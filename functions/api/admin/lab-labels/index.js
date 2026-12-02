// The lab's label library (server/lab.js, migration 0026), from the Lab card on /admin.
// GET  /api/admin/lab-labels: every label, in order.
// POST /api/admin/lab-labels { text, tone }: a new label, last in the order.
// One library for every client's lab: a label made for one client's lab is offered on all of them.
import { json } from '../_middleware.js';
import { loadLabels, checkLabel, labelIdFor } from '../../../../server/lab.js';

const NEEDS_MIGRATION = 'The label library needs migration 0026 on the database first.';

export async function onRequestGet({ env }) {
  const { labels, missing } = await loadLabels(env);
  return json({ labels, missing: !!missing });
}

export async function onRequestPost({ request, env }) {
  const { labels, missing } = await loadLabels(env);
  if (missing) return json({ error: NEEDS_MIGRATION }, 503);
  const label = checkLabel(await request.json().catch(() => null));
  if (label.error) return json({ error: label.error }, 400);
  if (labels.some((l) => l.text.toLowerCase() === label.text.toLowerCase())) return json({ error: 'There’s already a label with those words.' }, 409);
  const id = labelIdFor(label.text, new Set(labels.map((l) => l.id)));
  const sort = labels.reduce((max, l) => Math.max(max, l.sort), 0) + 10;
  await env.INTAKE.prepare('INSERT INTO lab_labels (id, text, tone, sort, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, label.text, label.tone, sort, new Date().toISOString()).run();
  return json({ labels: (await loadLabels(env)).labels }, 201);
}
