# Complaint process

How Steadfast Code handles a complaint from a client, or from anyone else about a site I built.
Written 2026-12-10 for the tech E&O insurance application, which asks whether there's a formal
process. The log lives at **/admin/complaints** in the Steadfast Code admin (the web admin and the
admin app), not in Plumb, which is the handyman business.

## How complaints come in

Most of them file themselves (since 2026-12-10):

- **The form at [/complaints](https://steadfastcode.tech/complaints)**, linked from every page's
  footer as "Something wrong?". It goes straight into the log, notifies me, and emails the person a
  receipt that says I have it and they'll hear back within 2 business days. That receipt is the
  acknowledgment in step 2; the complaint stays *Open* until I've answered it.
- **Mail to complaints@steadfastcode.tech.** It's a Proton address that forwards to
  `complaints@in.steadfastcode.tech`, where a Cloudflare Email Worker (`workers/complaints-mail`)
  files it in the log and notifies me. The original stays in Proton. No automatic receipt here, so
  spam doesn't get answers; acknowledge it myself.
- **Anything else** (a call, a client message, something said in person, a review): log it by hand
  on /admin/complaints.

Spam that gets into the log is set to *Dismissed*, which keeps the record without counting it.

## What counts as a complaint

Anything where someone is unhappy with the work, the service, a bill, or something on a site I
built, and says so: an email, a call, a client-portal message, something said in person, or an
online review. A routine change request isn't a complaint; it goes in the project's request queue as
usual. When in doubt, log it. A log with an extra entry costs nothing; a missing one is a gap.

## The steps

1. **Log it the same day.** The form and the complaints address do this on their own. Anything
   else goes on /admin/complaints: who it's from, how it came in, the day, the project if there is
   one, and what it's about in their words as near as I can get. A complaint that comes in as a
   client message also stays in that client's conversation.
2. **Acknowledge it within 2 business days.** Tell them I have it, what happens next, and when
   they'll hear from me. Set the status to *Acknowledged*; the log stamps the day. A form
   complaint's receipt email counts. One nobody has acknowledged after 2 business days shows *Late*
   on the log.
3. **Look into it.** Check the site, the contract and the messages. If something I built doesn't
   work the way I said it would, the contract already says I fix it free, so fix it.
4. **Settle it and write down how.** Fix, refund, credit, or a clear written answer for why not.
   Put what was done under *What was done* and set *Resolved*. Aim to settle within 10 business
   days, and tell them if it'll take longer and why.
5. **Escalate when it's more than a complaint.** If they mention a lawyer, a lawsuit, money for
   damages, a demand letter, or a claim that the site infringes someone's rights, or a regulator
   gets involved:
   - Don't admit fault, promise payment or offer a settlement.
   - Report it to the insurer (At-Bay) right away; claims-made coverage depends on reporting promptly.
   - Keep everything: emails, messages, the site's code and its history.
   - Set the status to *Escalated* and note who it went to and when.
6. **Look back once a quarter.** Read the log for anything that keeps coming up, and change the
   contract, the process or how sites are built so it stops.

## Where the records are

- The complaints log: `complaints` in the INTAKE database (`migrations/0030_complaints.sql`, and
  `0032_complaints_inbound.sql` for who to answer and where it came from), shown at
  /admin/complaints. Rules in `server/complaints.js`; the form is `functions/api/complaints/`, the
  mail reader `server/mail-text.js` and `workers/complaints-mail/`.
- The client's conversation and change requests: the project on /admin.
- The signed contract: the project's agreement, with its SHA-256.
