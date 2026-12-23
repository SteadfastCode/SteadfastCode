// GET /api/admin/routine: everything the box last told the Kol Emet server about the routine, for
// /admin/routine, plus the repos Daniel hid from the page. The page polls this every 15 seconds
// while it's open.
import { callRoutineApi } from '../../../../server/routine-api.js';
import { HIDDEN_REPOS_KEY, parseHidden } from '../../../../server/routine.js';

export async function onRequestGet({ env }) {
  const response = await callRoutineApi(env, '/bridge/routine');
  if (!response.ok) return response;
  const view = await response.json();
  const row = await env.INTAKE.prepare('SELECT value FROM settings WHERE key = ?').bind(HIDDEN_REPOS_KEY).first();
  const body = { ...view, hidden: parseHidden(row?.value) };
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
