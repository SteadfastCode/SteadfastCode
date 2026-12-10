// POST /api/complaints (2026-12-10): the public complaint form at /complaints. The complaint goes
// straight into the complaints log (server/complaints.js), Daniel gets a notification, and the
// person gets a receipt by email, which is the acknowledgment the process promises
// (docs/complaints.md). Then it redirects back with ?sent=1#sent.
//
// Like the contact form, this must never silently drop a complaint. If the log can't take it, the
// complaint is emailed to Daniel instead; if that fails too, the page gets ?sent=0 and asks the
// person to email. On a host without this function, the page's script opens the person's mail app.

import { cleanFormComplaint, fileComplaint, receiptEmail, markReceiptSent } from '../../../server/complaints.js';
import { notifyDaniel } from '../../../server/notify.js';

const LOG_URL = 'https://steadfastcode.tech/admin/complaints';

export async function onRequestPost({ request, env }) {
  const form = await request.formData().catch(() => null);
  if (!form) return redirect(request, 0);
  // Honeypot: a filled "company" field is a bot. Pretend it worked; give it nothing to learn from.
  if (form.get('company')) return redirect(request, 1);

  const cleaned = cleanFormComplaint(Object.fromEntries(form));
  if (cleaned.error) return redirect(request, 0);
  const complaint = cleaned.complaint;

  let id = null;
  if (env.INTAKE) {
    try {
      id = await fileComplaint(env, complaint);
    } catch {
      // The email below still gets it to Daniel.
    }
  }

  if (id !== null) {
    await notifyDaniel(env, { kind: 'complaint', title: `Complaint: ${complaint.who}`, body: complaint.summary, url: LOG_URL });
    // The receipt is a courtesy on top of a complaint that's already safe in the log.
    const receipt = receiptEmail(complaint);
    const sent = await sendEmail(env, { to: complaint.email, replyTo: env.CONTACT_TO || 'support@steadfastcode.tech', ...receipt });
    if (sent) await markReceiptSent(env, id).catch(() => {});
    return redirect(request, 1);
  }

  // The log couldn't take it: email it to Daniel so it isn't lost.
  const delivered = await sendEmail(env, {
    to: env.CONTACT_TO || 'support@steadfastcode.tech',
    replyTo: complaint.email,
    subject: `Complaint (not in the log): ${complaint.who}`,
    text: [`From: ${complaint.who} <${complaint.email}>`, `Phone: ${complaint.phone || '-'}`, '', complaint.summary, '', 'The complaints log could not save this one. Log it by hand on /admin/complaints.'].join('\n'),
  });
  return redirect(request, delivered ? 1 : 0);
}

/** One email through Resend. False when Resend isn't set up or refused it. */
async function sendEmail(env, { to, replyTo, subject, text }) {
  if (!env.RESEND_API_KEY) return false;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RESEND_API_KEY}` },
      body: JSON.stringify({
        from: env.CONTACT_FROM || 'Steadfast Code website <site@steadfastcode.tech>',
        to: [to],
        reply_to: replyTo,
        subject,
        text,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// The fragment shows the page's answer without JavaScript (src/components/FormSent.astro).
function redirect(request, ok) {
  const answer = ok ? 'sent' : 'notsent';
  return Response.redirect(new URL(`/complaints?sent=${ok}#${answer}`, request.url).toString(), 303);
}
