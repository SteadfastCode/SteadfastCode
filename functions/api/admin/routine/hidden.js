// POST /api/admin/routine/hidden { repo, hidden }: hide a repo from /admin/routine, or show it
// again. The list lives in the INTAKE settings table (server/routine.js HIDDEN_REPOS_KEY); the
// routine itself is untouched.
import { json } from '../_middleware.js';
import { HIDDEN_REPOS_KEY, parseHidden, toggleHidden } from '../../../../server/routine.js';

export async function onRequestPost({ request, env }) {
  const input = await request.json().catch(() => ({}));
  const repo = String(input.repo ?? '');
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo)) return json({ error: 'That is not a repo name.' }, 400);
  const row = await env.INTAKE.prepare('SELECT value FROM settings WHERE key = ?').bind(HIDDEN_REPOS_KEY).first();
  const hidden = toggleHidden(parseHidden(row?.value), repo, input.hidden !== false);
  await env.INTAKE.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(HIDDEN_REPOS_KEY, JSON.stringify(hidden), new Date().toISOString())
    .run();
  return json({ hidden });
}
