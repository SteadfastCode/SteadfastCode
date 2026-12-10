// The complaints mailbox (2026-12-10): a Cloudflare Email Worker. Proton forwards mail sent to
// complaints@steadfastcode.tech to this Worker's address (complaints@in.steadfastcode.tech, a
// subdomain with Cloudflare Email Routing, because Proton keeps the main domain's mail). The Worker
// reads who it's from, the subject and the text (server/mail-text.js) and hands them to the site's
// POST /api/complaints/inbound, which files the complaint in the log and notifies Daniel.
//
// The original stays in Daniel's Proton inbox either way, so a failure here loses nothing; it's
// logged, and the message is accepted rather than bounced back to the person who complained.

import { readMail } from '../../server/mail-text.js';

const DEFAULT_URL = 'https://steadfastcode.tech/api/complaints/inbound';
// Big enough for any written complaint; attachments past this are cut, not read.
const MAX_BYTES = 2_000_000;

export default {
  async email(message, env) {
    const raw = await readRaw(message.raw, MAX_BYTES);
    const mail = readMail(raw);
    if (!mail.email) mail.email = message.from;
    try {
      const response = await fetch(env.COMPLAINTS_INBOUND_URL || DEFAULT_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.COMPLAINTS_INBOUND_SECRET}` },
        body: JSON.stringify(mail),
      });
      if (!response.ok) console.error(`complaints inbound answered ${response.status}: ${await response.text()}`);
    } catch (error) {
      console.error(`complaints inbound failed: ${error.message}`);
    }
  },
};

/** The raw message as text, up to a size limit. */
async function readRaw(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.releaseLock();
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes.slice(0, limit));
}
