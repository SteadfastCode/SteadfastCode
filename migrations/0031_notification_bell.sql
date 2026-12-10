-- The notifications bell (2026-12-10, Daniel: "Let's add notifications and a bell"). The queue in
-- 0014 already holds everything the site tells Daniel (a new lead, a signature, a care plan, a
-- client's upload or request); the bell in the admin's top bar lists it, so read_at says which
-- ones he has seen there. Everything already in the queue was pushed or sent on Signal long ago,
-- so it starts out read and the bell opens at zero.
ALTER TABLE notifications ADD COLUMN read_at TEXT;
UPDATE notifications SET read_at = COALESCE(sent_at, at);
CREATE INDEX notifications_unread ON notifications (read_at, id);

-- The first complaint reminders: one when a complaint's acknowledgment is due today, one when it
-- is late (server/notifications.js). `reminded` is the last one sent (due | late), so each goes once.
ALTER TABLE complaints ADD COLUMN reminded TEXT;
