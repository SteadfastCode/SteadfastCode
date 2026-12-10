-- Complaints that come in on their own (2026-12-10, Daniel: "Can we make it automatic?"): the form
-- at /complaints and mail to complaints@steadfastcode.tech both write straight into the log. The
-- columns say who to answer and where it came from. A form complaint's receipt email stamps the
-- existing acknowledged_on column. Rules in server/complaints.js.
ALTER TABLE complaints ADD COLUMN email TEXT;                           -- who to answer, when it came in on its own
ALTER TABLE complaints ADD COLUMN phone TEXT;                           -- from the form, if they gave one
ALTER TABLE complaints ADD COLUMN source TEXT NOT NULL DEFAULT 'admin'; -- admin | form | email
