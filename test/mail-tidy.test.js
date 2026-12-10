// The complaints log's mail tidying and link display (server/mail-tidy.js), and Proton's real
// forwarding mail, which arrived from no-reply@mail.proton.me and was filed as a complaint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tidyMailText, textToHtml, shortUrl } from '../server/mail-tidy.js';
import { cleanMailComplaint, forwardingConfirmationLink } from '../server/complaints.js';

const TOKEN = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.' + 'x'.repeat(200);
const PROTON_TEXT = [
  'Confirm forwarding request',
  '',
  'complaints@steadfastcode.tech wants to forward emails to your email address.',
  '',
  '[Proton](https://proton.me/)',
  '',
  'Confirm forwarding request',
  '',
  'complaints@steadfastcode.tech wants to forward emails to your email address. Confirm to activate the forwarding. You can stop the forwarding anytime.',
  '',
  `[Accept forwarding](https://account.proton.me/email-forwarding/accept#${TOKEN})`,
  '',
  `[Decline forwarding](https://account.proton.me/email-forwarding/decline#${TOKEN})`,
  '',
  'Stay secure,',
  'The Proton Team',
  '',
  'Connect with the Proton community',
  '',
  '[Twitter](https://twitter.com/ProtonPrivacy)',
  '',
  '[Reddit](https://reddit.com/r/ProtonMail)',
  '',
  '[LinkedIn](https://www.linkedin.com/company/protonprivacy/)',
].join('\n');

test('Proton mail from a subdomain is the forwarding confirmation, with the accept link', () => {
  const link = forwardingConfirmationLink({ email: 'no-reply@mail.proton.me', subject: 'Confirm forwarding request', text: PROTON_TEXT });
  assert.equal(link, `https://account.proton.me/email-forwarding/accept#${TOKEN}`);
});

test('a look-alike domain is not Proton', () => {
  assert.equal(forwardingConfirmationLink({ email: 'x@notproton.me', subject: 'forward', text: 'https://proton.me/forward' }), null);
});

test('the footer, link rows, quoted reply and signature come off', () => {
  const tidy = tidyMailText(PROTON_TEXT);
  assert.ok(tidy.endsWith('The Proton Team'), tidy);
  assert.ok(!tidy.includes('Twitter'));
  const reply = 'The menu is broken on my phone.\n\nThanks,\nSam\n-- \nSam Smith | Bakery\n\nOn Tue, Dec 9, 2026 at 9:00 AM Daniel wrote:\n> Hi';
  assert.equal(tidyMailText(reply), 'The menu is broken on my phone.\n\nThanks,\nSam');
});

test('a complaint keeps its own words, even ones that look like a footer', () => {
  assert.equal(tidyMailText('I tried to unsubscribe and it failed.'), 'I tried to unsubscribe and it failed.');
  const filed = cleanMailComplaint({ email: 'sam@example.com', subject: 'Broken menu', text: 'It is broken.\n\nUnsubscribe here: https://example.com/u' });
  assert.equal(filed.complaint.summary, 'Broken menu\n\nIt is broken.');
});

test('links show as short clickable labels, and the rest is escaped', () => {
  const html = textToHtml(`See [Accept forwarding](https://account.proton.me/a#${TOKEN}) or https://example.com/a/very/long/path/that/keeps/going/on?x=${TOKEN} <b>`);
  assert.match(html, /<a href="https:\/\/account\.proton\.me\/a#eyJ[^"]+"[^>]*>Accept forwarding<\/a>/);
  assert.ok(!html.includes(`>${TOKEN}`));
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(!html.replace(/href="[^"]*"/g, '').includes(TOKEN), 'no long token shown as text');
  assert.equal(textToHtml('[x](javascript:alert(1))'), '[x](javascript:alert(1))');
});

test('shortUrl keeps the host and hints at the rest', () => {
  assert.equal(shortUrl('https://proton.me/'), 'proton.me');
  assert.equal(shortUrl(`https://account.proton.me/email-forwarding/accept#${TOKEN}`), 'account.proton.me/email-forwarding/accept…');
});
