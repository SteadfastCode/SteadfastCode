// The complaints log (server/complaints.js): what a new complaint needs, the two-business-day
// acknowledgment, and the days a status change stamps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanComplaint, complaintChange, ackDue, isLate, today, STATUSES, CHANNELS, cleanFormComplaint, cleanMailComplaint, receiptEmail, complaintFromRow, forwardingConfirmationLink } from '../server/complaints.js';
import { readMail, plainTextOf, decodeHeader, parseAddress } from '../server/mail-text.js';

const noonFriday = new Date('2026-12-11T17:00:00Z');

test('a new complaint needs who and what; the day defaults to today on Daniel’s calendar', () => {
  const made = cleanComplaint({ who: '  Jane   Smith ', summary: ' The menu page is wrong. ', channel: 'phone' }, noonFriday);
  assert.deepEqual(made.complaint, { who: 'Jane Smith', summary: 'The menu page is wrong.', channel: 'phone', receivedOn: '2026-12-11', projectId: null });
  assert.equal(cleanComplaint({ who: 'A', summary: 'B', channel: 'carrier pigeon' }, noonFriday).complaint.channel, 'other');
  assert.match(cleanComplaint({ summary: 'B' }, noonFriday).error, /who/);
  assert.match(cleanComplaint({ who: 'A' }, noonFriday).error, /what the complaint is/);
  assert.match(cleanComplaint({ who: 'A', summary: 'B', receivedOn: 'last week' }, noonFriday).error, /date/);
  assert.match(cleanComplaint({ who: 'A', summary: 'B', receivedOn: '2026-12-12' }, noonFriday).error, /future/);
  assert.ok(CHANNELS.includes('email') && STATUSES.includes('escalated'));
});

test('the acknowledgment is due two business days after it came in, weekends skipped', () => {
  assert.equal(ackDue('2026-12-07'), '2026-12-09', 'Monday → Wednesday');
  assert.equal(ackDue('2026-12-10'), '2026-12-14', 'Thursday → Monday');
  assert.equal(ackDue('2026-12-11'), '2026-12-15', 'Friday → Tuesday');
  assert.equal(ackDue('2026-12-12'), '2026-12-15', 'Saturday → Tuesday');
  assert.equal(isLate({ status: 'open', receivedOn: '2026-12-07' }, '2026-12-09'), false, 'due today is not late');
  assert.equal(isLate({ status: 'open', receivedOn: '2026-12-07' }, '2026-12-10'), true);
  assert.equal(isLate({ status: 'acknowledged', receivedOn: '2026-12-07' }, '2026-12-10'), false);
  // A form complaint's receipt is its acknowledgment: open, but not late.
  assert.equal(isLate({ status: 'open', receivedOn: '2026-12-07', acknowledgedOn: '2026-12-07' }, '2026-12-10'), false);
  assert.equal(isLate({ status: 'open', received_on: '2026-12-07', acknowledged_on: null }, '2026-12-10'), true, 'a raw row reads the same');
  assert.equal(isLate({ status: 'dismissed', receivedOn: '2026-12-07' }, '2026-12-10'), false);
  assert.equal(today(new Date('2026-12-11T03:00:00Z')), '2026-12-10', 'late evening in Lititz is still that day');
});

test('a status change stamps the day it was acknowledged and settled, the first time only', () => {
  const open = { status: 'open', acknowledged_on: null, resolved_on: null };
  assert.deepEqual(complaintChange(open, { status: 'acknowledged' }, noonFriday).set, { status: 'acknowledged', acknowledged_on: '2026-12-11', resolved_on: null, updated_at: noonFriday.toISOString() });
  // Straight to resolved: acknowledged that day too.
  const resolved = complaintChange(open, { status: 'resolved', resolution: ' Fixed the menu, called her back. ' }, noonFriday).set;
  assert.deepEqual([resolved.acknowledged_on, resolved.resolved_on, resolved.resolution], ['2026-12-11', '2026-12-11', 'Fixed the menu, called her back.']);
  const earlier = { status: 'acknowledged', acknowledged_on: '2026-12-08', resolved_on: null };
  assert.equal(complaintChange(earlier, { status: 'escalated' }, noonFriday).set.acknowledged_on, undefined, 'the first acknowledgment stands');
  assert.equal(complaintChange(earlier, { status: 'escalated' }, noonFriday).set.resolved_on, '2026-12-11');
  const spam = complaintChange(open, { status: 'dismissed' }, noonFriday).set;
  assert.deepEqual([spam.acknowledged_on, spam.resolved_on], [undefined, '2026-12-11'], 'dismissing spam isn’t acknowledging anyone');
  assert.match(complaintChange(open, { status: 'done' }, noonFriday).error, /status/);
  assert.match(complaintChange(open, {}, noonFriday).error, /Nothing/);
  assert.match(complaintChange(open, { summary: ' ' }, noonFriday).error, /what the complaint is/);
});

test('the migrations have every column the rules write', () => {
  const sql = fs.readFileSync('migrations/0030_complaints.sql', 'utf8');
  for (const column of ['project_id', 'who', 'channel', 'summary', 'received_on', 'status', 'acknowledged_on', 'resolved_on', 'resolution', 'created_at', 'updated_at']) {
    assert.match(sql, new RegExp(`\\n  ${column} `), column);
  }
  const added = fs.readFileSync('migrations/0032_complaints_inbound.sql', 'utf8');
  for (const column of ['email', 'phone', 'source']) assert.match(added, new RegExp(`ADD COLUMN ${column} `), column);
});

test('the site’s form files a complaint with who to answer, and the business in front of the summary', () => {
  const made = cleanFormComplaint({ name: ' Jane Smith ', email: 'jane@example.com', phone: '717-555-0100', about: 'Smith Bakery', message: ' The menu page is blank. ' }, noonFriday).complaint;
  assert.deepEqual(made, { who: 'Jane Smith', email: 'jane@example.com', phone: '717-555-0100', summary: 'About Smith Bakery: The menu page is blank.', channel: 'form', source: 'form', receivedOn: '2026-12-11', projectId: null });
  assert.equal(cleanFormComplaint({ name: 'A', email: 'a@b.co', message: 'x' }, noonFriday).complaint.phone, null);
  assert.equal(cleanFormComplaint({ email: 'a@b.co', message: 'x' }).error, 'name');
  assert.equal(cleanFormComplaint({ name: 'A', email: 'not an address', message: 'x' }).error, 'email');
  assert.equal(cleanFormComplaint({ name: 'A', email: 'a@b.co', message: ' ' }).error, 'message');
  const receipt = receiptEmail(made);
  assert.match(receipt.text, /^Hi Jane,/);
  assert.match(receipt.text, /within two business days/);
  assert.match(receipt.text, /About Smith Bakery: The menu page is blank\./, 'they get a copy of what they sent');
  assert.ok(CHANNELS.includes('form') && STATUSES.includes('dismissed'));
});

test('mail to the complaints address files the subject and text, from whoever sent it', () => {
  const made = cleanMailComplaint({ name: 'Jane Smith', email: 'jane@example.com', subject: 'Site down', text: 'Nothing loads since Monday.' }, noonFriday).complaint;
  assert.deepEqual([made.who, made.email, made.summary, made.channel, made.source], ['Jane Smith', 'jane@example.com', 'Site down\n\nNothing loads since Monday.', 'email', 'email']);
  assert.equal(cleanMailComplaint({ email: 'jane@example.com', text: 'Hi' }, noonFriday).complaint.who, 'jane@example.com', 'no name, the address stands in');
  assert.match(cleanMailComplaint({ text: 'Hi' }).error, /address/);
  assert.match(cleanMailComplaint({ email: 'jane@example.com' }).error, /empty/);
  assert.equal(complaintFromRow({ id: 1, who: 'x', summary: 'y', received_on: '2026-12-10', status: 'open' }).source, 'admin', 'a row from before 0032 reads as logged by hand');
});

test('the mail reader finds the sender, the subject and the plain text in real-shaped mail', () => {
  const simple = 'From: "Jane Smith" <jane@example.com>\r\nSubject: =?UTF-8?B?U2l0ZSBpcyBkb3duIOKAlCBoZWxw?=\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nNothing loads.\r\n';
  assert.deepEqual(readMail(simple), { name: 'Jane Smith', email: 'jane@example.com', subject: 'Site is down — help', text: 'Nothing loads.' });
  const multipart = [
    'From: jane@example.com',
    'Subject: Bill',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    'preamble',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'The invoice says =2450 but we agreed on less. Caf=C3=A9 owner, long line that=',
    ' wraps.',
    '--b1',
    'Content-Type: text/html',
    '',
    '<p>ignored</p>',
    '--b1--',
  ].join('\r\n');
  assert.deepEqual(readMail(multipart), { name: '', email: 'jane@example.com', subject: 'Bill', text: 'The invoice says $50 but we agreed on less. Café owner, long line that wraps.' });
  const htmlOnly = 'From: a@b.co\nContent-Type: text/html\nContent-Transfer-Encoding: base64\n\n' + Buffer.from('<div>Hello &amp; thanks<br>Line two</div><script>x()</script>').toString('base64');
  assert.equal(plainTextOf(htmlOnly), 'Hello & thanks\nLine two');
  const nested = 'Content-Type: multipart/mixed; boundary=outer\n\n--outer\nContent-Type: multipart/alternative; boundary=inner\n\n--inner\nContent-Type: text/plain\n\nDeep text\n--inner--\n--outer\nContent-Type: application/pdf\nContent-Transfer-Encoding: base64\n\nAAAA\n--outer--';
  assert.equal(plainTextOf(nested), 'Deep text');
  assert.equal(decodeHeader('=?iso-8859-1?Q?Caf=E9_owner?='), 'Café owner');
  assert.deepEqual(parseAddress('bob@example.com'), { name: '', email: 'bob@example.com' });
  // A forward that rewrote From keeps the person in Reply-To.
  assert.equal(readMail('From: forwarder@proton.me\nReply-To: Jane <jane@example.com>\n\nhi').email, 'jane@example.com');
});

test('Proton’s forwarding confirmation is picked out with its link, and nothing else is', () => {
  const html = 'From: Proton <no-reply@proton.me>\nSubject: Confirm email forwarding\nContent-Type: text/html\n\n<p>Someone wants to forward mail to you.</p><a href="https://account.proton.me/forward-confirm?token=abc123">Confirm forwarding</a> <a href="https://proton.me/support/email-forwarding">Learn more</a>';
  const mail = readMail(html);
  assert.equal(forwardingConfirmationLink(mail), 'https://account.proton.me/forward-confirm?token=abc123');
  assert.equal(forwardingConfirmationLink({ email: 'jane@example.com', subject: 'Please forward this', text: 'https://proton.me/x' }), null, 'only from Proton');
  assert.equal(forwardingConfirmationLink({ email: 'no-reply@proton.me', subject: 'Your invoice', text: 'https://proton.me/billing' }), null, 'only about forwarding');
});
