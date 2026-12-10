-- "How did you hear about me?" (2026-12-10, Daniel): the contact form's optional question, stored
-- with the lead as one line of text, the choice's label plus anything the visitor typed beside it
-- (server/heard.js). NULL for a lead that skipped it or came in another way.
ALTER TABLE leads ADD COLUMN heard_from TEXT;
