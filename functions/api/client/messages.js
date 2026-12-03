// GET /api/client/messages: the conversation with Daniel (opening it marks his messages read;
// with ?peek=1 it doesn't, for a poll from a window the client isn't looking at, and Daniel viewing
// as the client never does).
// POST /api/client/messages { body }: write to Daniel. The box tells him by push, or on Signal.
import { json } from './_middleware.js';
import { cleanMessage, thread, addMessage } from '../../../server/messages.js';

export async function onRequestGet({ request, env, data }) {
  return json({ messages: await thread(env, data.project.id, 'client', { markRead: !data.adminView && !new URL(request.url).searchParams.has('peek') }) });
}

export async function onRequestPost({ request, env, data }) {
  const m = cleanMessage(await request.json().catch(() => null));
  if (m.error) return json({ error: m.error }, 400);
  // Signed with the person whose link this is; a shared link, as before, with the project's contact.
  const name = data.person?.name || (JSON.parse(data.project.answers).contactName || '').trim();
  await addMessage(env, data.project.id, 'client', name, m.text, data.person ? { personId: data.person.id } : null);
  return json({ messages: await thread(env, data.project.id, 'client') });
}
