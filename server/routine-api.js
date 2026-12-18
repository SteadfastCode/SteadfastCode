// The one way the Routine page's functions call the Kol Emet server: its base address, the
// ROUTINE_VIEW_TOKEN that only these functions hold (the browser never sees it), and an answer the
// page can show when the call fails. See server/routine.js for why the routine lives there.
import { routineApiBase } from './routine.js';

// The same answer shape as functions/api/admin/_middleware.js gives, kept here so server/ does not
// reach into functions/.
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** `fetchImpl` is for the tests; a deployment uses the platform's fetch. */
export async function callRoutineApi(env, path, init = {}, fetchImpl = fetch) {
  const token = env.ROUTINE_VIEW_TOKEN;
  if (!token) {
    return json({ error: 'ROUTINE_VIEW_TOKEN is not set on this deployment, so the page can’t reach the routine.' }, 503);
  }
  const headers = { authorization: `Bearer ${token}`, accept: 'application/json' };
  if (init.body) headers['content-type'] = 'application/json';
  let response;
  try {
    response = await fetchImpl(routineApiBase(env) + path, { ...init, headers });
  } catch (err) {
    return json({ error: `The Kol Emet server didn’t answer: ${err.message}` }, 502);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body?.detail || body?.error || `status ${response.status}`;
    return json({ error: `The Kol Emet server said no: ${detail}` }, response.status === 400 ? 400 : 502);
  }
  return json(body);
}
