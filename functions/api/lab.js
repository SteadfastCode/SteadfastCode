// GET /api/lab?site=<the lab's host>: Daniel's changes to a lab's landing page (server/lab.js), for
// the page to apply on load: { labels: { <id>: { text, tone } }, tests: { <folder>: { shown, labels,
// status, updated } } }. Public and read only, from any origin (the lab lives on its own pages.dev
// address): it says which tests are listed, which labels each wears, and what the labels say, and
// nothing else. A lab no project points at gets no tests; the labels are the same for every lab.
// `status` is a test's first label, for a lab page built before tests had several.
import { labHost, loadLabels, loadOverrides, inLibraryOrder } from '../../server/lab.js';

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });

export async function onRequestGet({ request, env }) {
  const site = labHost(new URL(request.url).searchParams.get('site') || '');
  if (!site || !env.INTAKE) return answer({ labels: {}, tests: {} });
  const { labels: library } = await loadLabels(env);
  const labels = Object.fromEntries(library.map((l) => [l.id, { text: l.text, tone: l.tone }]));
  const { results } = await env.INTAKE.prepare("SELECT id, answers FROM projects WHERE json_extract(answers, '$.labUrl') LIKE ?").bind(`%${site}%`).all();
  const project = results.find((p) => labHost(JSON.parse(p.answers).labUrl) === site);
  if (!project) return answer({ labels, tests: {} });
  const { byFolder } = await loadOverrides(env, project.id);
  const tests = {};
  for (const [folder, o] of Object.entries(byFolder)) {
    // Only labels still in the library, in its order. A choice emptied by deletions is left out, so
    // the page keeps the build's; one he made empty on purpose is sent empty.
    const chosen = o.labels == null ? null : inLibraryOrder(o.labels, library);
    const send = chosen !== null && (chosen.length > 0 || o.labels.length === 0);
    tests[folder] = {
      ...(o.shown == null ? {} : { shown: o.shown === 1 }),
      ...(send ? { labels: chosen, ...(chosen.length ? { status: chosen[0] } : {}) } : {}),
      ...(o.updated ? { updated: o.updated } : {}),
    };
  }
  return answer({ labels, tests });
}
