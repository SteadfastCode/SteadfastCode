// POST /api/complaints/inbound (2026-12-10): where workers/complaints-mail hands over a complaint that
// arrived as mail to complaints@steadfastcode.tech. Bearer COMPLAINTS_INBOUND_SECRET, the same secret
// the Worker holds; without it configured the endpoint doesn't exist as far as a caller can tell.
// Body: { email, name?, subject?, text? }. Proton's forwarding confirmation becomes a notification
// with its link, not a complaint. No receipt is sent: the mail is already in Daniel's
// inbox, and an automatic reply to every message that reaches the address would answer spam too.

import { cleanMailComplaint, fileComplaint, forwardingConfirmationLink } from '../../../server/complaints.js';
import { notifyDaniel } from '../../../server/notify.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Same length and same bytes, checked without an early exit on the first difference. */
function sameSecret(given, expected) {
  const a = new TextEncoder().encode(String(given ?? ''));
  const b = new TextEncoder().encode(String(expected ?? ''));
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function onRequestPost({ request, env }) {
  if (!env.COMPLAINTS_INBOUND_SECRET) return json({ error: 'Not found.' }, 404);
  const auth = request.headers.get('authorization') ?? '';
  if (!sameSecret(auth, `Bearer ${env.COMPLAINTS_INBOUND_SECRET}`)) return json({ error: 'Not allowed.' }, 401);
  if (!env.INTAKE) return json({ error: 'The INTAKE database is not bound to this deployment.' }, 503);
  const mail = await request.json().catch(() => null);
  // Proton's forwarding confirmation isn't a complaint: hand Daniel its link instead. The link goes
  // in the body too, because a notification's url is cut at 300 characters.
  const confirmLink = forwardingConfirmationLink(mail);
  if (confirmLink) {
    await notifyDaniel(env, { kind: 'complaint', title: 'Confirm the complaints@ forward in Proton', body: `Proton sent its forwarding confirmation to the complaints mailbox. Open this link to turn forwarding on: ${confirmLink}`, url: confirmLink.length <= 300 ? confirmLink : 'https://account.proton.me/mail/forwarding' });
    return json({ confirmation: true }, 202);
  }
  const cleaned = cleanMailComplaint(mail);
  if (cleaned.error) return json({ error: cleaned.error }, 400);
  const id = await fileComplaint(env, cleaned.complaint);
  await notifyDaniel(env, { kind: 'complaint', title: `Complaint by email: ${cleaned.complaint.who}`, body: cleaned.complaint.summary, url: 'https://steadfastcode.tech/admin/complaints' });
  return json({ id }, 201);
}
