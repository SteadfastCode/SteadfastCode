// POST /api/admin/notifications/read { upTo }: the bell was opened; mark read everything up to the
// newest notification it showed.
import { json } from '../_middleware.js';
import { markRead, NOT_READY } from '../../../../server/notifications.js';

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  try {
    const result = await markRead(env, body?.upTo);
    if (result.error) return json({ error: result.error }, 400);
    return json(result);
  } catch {
    return json({ error: NOT_READY }, 503);
  }
}
