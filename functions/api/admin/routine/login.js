// POST /api/admin/routine/login { step: start | finish | cancel, kind?, id?, code? }: sign the
// steadfast-ai box in to Claude again (server/box-login.js has the why). Sent to the box through
// the Kol Emet server like the queue edits. Answers the box's reply if it comes back within a few
// seconds; otherwise its id, which the page reads at /api/admin/routine/reply/<id>.
//
// Admins only, like every /api/admin route (the middleware checks Cloudflare Access and
// ADMIN_EMAILS). The code passes through here and is never logged or kept.
import { loginRequest } from '../../../../server/box-login.js';
import { json } from '../_middleware.js';
import { callRoutineApi } from '../../../../server/routine-api.js';

// Starting a sign-in waits for the box to print its link, which takes a few seconds more than a
// queue edit; still well inside a Pages function's time.
const WAIT_SECONDS = 20;

export async function onRequestPost({ request, env }) {
  const input = await request.json().catch(() => ({}));
  const checked = loginRequest(input);
  if (checked.error) return json({ error: checked.error }, 400);
  const body = JSON.stringify({ ...checked.body, wait_seconds: WAIT_SECONDS });
  return callRoutineApi(env, '/bridge/routine/queue', { method: 'POST', body });
}
