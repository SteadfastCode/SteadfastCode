// GET /api/admin/notifications: the bell's list, newest first, with the unread count
// (server/notifications.js). Asking also queues any complaint reminder that's owed.
import { json } from '../_middleware.js';
import { notificationFeed, NOT_READY } from '../../../../server/notifications.js';

export async function onRequestGet({ env }) {
  try {
    return json(await notificationFeed(env));
  } catch {
    return json({ error: NOT_READY }, 503);
  }
}
