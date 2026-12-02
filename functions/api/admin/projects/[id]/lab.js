// GET /api/admin/projects/:id/lab: the lab card, the build's tests with Daniel's changes on top, and
// the label library the status menu offers.
// POST /api/admin/projects/:id/lab { folder, shown?, labels?, reset? }: change one test's place on
// the lab's landing page (server/lab.js). `labels` is a list of label ids, like tags (an older
// card's single `status` means a list of one). New labels date the test today, so it reads as
// updated.
import { json } from '../../_middleware.js';
import { readManifest, loadOverrides, loadLabels, mergeTest, checkLabChange, labToday } from '../../../../../server/lab.js';
import { logEvent } from '../../../../../server/view.js';

async function card(env, p) {
  const labUrl = JSON.parse(p.answers).labUrl || null;
  const library = await loadLabels(env);
  if (!labUrl) return { labUrl: null, tests: [], labels: library.labels, labelsMissing: !!library.missing };
  const [manifest, overrides] = await Promise.all([readManifest(labUrl), loadOverrides(env, p.id)]);
  return {
    labUrl,
    error: manifest.error || null,
    missing: !!overrides.missing,
    labels: library.labels,
    labelsMissing: !!library.missing,
    // Before migration 0027 a test can wear only one label; the card says so.
    oneLabelOnly: !!overrides.labelsMissing,
    tests: (manifest.tests || []).map((t) => mergeTest(t, overrides.byFolder[t.folder], library.labels)),
  };
}

export async function onRequestGet({ env, params }) {
  const p = await env.INTAKE.prepare('SELECT id, answers FROM projects WHERE id = ?').bind(params.id).first();
  if (!p) return json({ error: 'No such project.' }, 404);
  return json(await card(env, p));
}

export async function onRequestPost({ request, env, params, data }) {
  const p = await env.INTAKE.prepare('SELECT id, answers FROM projects WHERE id = ?').bind(params.id).first();
  if (!p) return json({ error: 'No such project.' }, 404);
  const { labels } = await loadLabels(env);
  const c = checkLabChange(await request.json().catch(() => null), new Set(labels.map((l) => l.id)));
  if (c.error) return json({ error: c.error }, 400);
  const now = new Date().toISOString();
  const setsLabels = c.labels !== undefined;
  // The first label also goes in the old status column, for anything that still reads only that.
  const first = setsLabels ? (c.labels[0] ?? null) : null;
  try {
    if (c.reset) {
      await env.INTAKE.prepare('DELETE FROM lab_tests WHERE project_id = ? AND folder = ?').bind(p.id, c.folder).run();
    } else {
      // Only what was sent changes; the rest of the row (or the build's say) stands.
      await env.INTAKE.prepare(`INSERT INTO lab_tests (project_id, folder, shown, status, labels, updated, set_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT (project_id, folder) DO UPDATE SET
          shown = CASE WHEN ?8 THEN excluded.shown ELSE lab_tests.shown END,
          status = CASE WHEN ?9 THEN excluded.status ELSE lab_tests.status END,
          labels = CASE WHEN ?9 THEN excluded.labels ELSE lab_tests.labels END,
          updated = CASE WHEN ?9 THEN excluded.updated ELSE lab_tests.updated END,
          set_at = excluded.set_at`)
        .bind(p.id, c.folder, c.shown === undefined ? null : c.shown ? 1 : 0, first, setsLabels ? JSON.stringify(c.labels) : null, setsLabels ? labToday() : null, now, c.shown !== undefined ? 1 : 0, setsLabels ? 1 : 0).run();
    }
  } catch (e) {
    if (/no such table/i.test(e.message)) return json({ error: 'The lab card needs migration 0025 on the database first.' }, 503);
    if (/no such column: labels|has no column named labels/i.test(e.message)) return json({ error: 'Several labels on a test needs migration 0027 on the database first.' }, 503);
    throw e;
  }
  const named = setsLabels ? (c.labels.length ? `labelled ${c.labels.join(', ')}` : 'no labels') : null;
  const what = c.reset ? 'back to what the build says' : [c.shown === undefined ? null : c.shown ? 'listed' : 'held back', named].filter(Boolean).join(', ');
  await logEvent(env, p.id, data.email, `Lab: ${c.folder} ${what}`);
  return json(await card(env, p));
}
