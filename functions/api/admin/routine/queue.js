// POST /api/admin/routine/queue { action, repo, id?, items?, off? }: promote, demote, prioritize or
// ack, sent to the box through the Kol Emet server. Answers the box's reply if it comes back within
// a few seconds; otherwise its id, which the page reads at /api/admin/routine/reply/<id>.
import { queueRequest } from '../../../../server/routine.js';
import { json } from '../_middleware.js';
import { callRoutineApi } from '../../../../server/routine-api.js';

// Long enough for the usual answer, short enough to stay well inside a Pages function's time.
const WAIT_SECONDS = 8;

export async function onRequestPost({ request, env }) {
  const input = await request.json().catch(() => ({}));
  const checked = queueRequest(input);
  if (checked.error) return json({ error: checked.error }, 400);
  const body = JSON.stringify({ ...checked.body, wait_seconds: WAIT_SECONDS });
  return callRoutineApi(env, '/bridge/routine/queue', { method: 'POST', body });
}
