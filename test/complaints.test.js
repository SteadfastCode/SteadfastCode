// The complaints log (server/complaints.js): what a new complaint needs, the two-business-day
// acknowledgment, and the days a status change stamps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanComplaint, complaintChange, ackDue, isLate, today, STATUSES, CHANNELS } from '../server/complaints.js';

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
  assert.match(complaintChange(open, { status: 'done' }, noonFriday).error, /status/);
  assert.match(complaintChange(open, {}, noonFriday).error, /Nothing/);
  assert.match(complaintChange(open, { summary: ' ' }, noonFriday).error, /what the complaint is/);
});

test('the migration has every column the rules write', () => {
  const sql = fs.readFileSync('migrations/0030_complaints.sql', 'utf8');
  for (const column of ['project_id', 'who', 'channel', 'summary', 'received_on', 'status', 'acknowledged_on', 'resolved_on', 'resolution', 'created_at', 'updated_at']) {
    assert.match(sql, new RegExp(`\\n  ${column} `), column);
  }
});
