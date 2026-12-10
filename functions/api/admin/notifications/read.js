// POST /api/admin/notifications/read { upTo }: the bell was opened; mark read everything up to the
// newest notification it showed.
// POST /api/admin/notifications/read { tapped: { id?, title?, url? } }: a push was tapped on the
// phone; mark read the one it was (server/notifications.js markTapped).
import { json } from '../_middleware.js';
import { markRead, markTapped, NOT_READY } from '../../../../server/notifications.js';

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  try {
    const result = body?.tapped
      ? await markTapped(env, body.tapped)
      : await markRead(env, body?.upTo);
    if (result.error) return json({ error: result.error }, 400);
    return json(result);
  } catch {
    return json({ error: NOT_READY }, 503);
  }
}
