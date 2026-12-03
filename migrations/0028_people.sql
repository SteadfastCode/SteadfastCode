-- The people on a client's side (2026-12-03). A project had one private link and one name, the
-- contact's. A team (Lowen Games: Andrew, Chazz, Dan) shares that link, so nothing said who wrote a
-- message. Now a project can list its people. The shared link opens on "Who's here?", and choosing a
-- name leads to that person's own link, which they can bookmark. It is a name tag, not a login:
-- whoever holds a link is that person as far as the portal knows.
--
--   role  'member', or 'admin': may add people from the client side. Daniel can do everything
--         from /admin.
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX people_project ON people (project_id);

-- A link that is one person's. NULL is the project's shared link, as every link was before.
ALTER TABLE client_links ADD COLUMN person_id TEXT;

-- Who wrote a message, and feedback sent from a lab page (server/people.js, functions/api/lab/feedback.js):
--   person_id  the person, when the link they wrote from was theirs
--   kind       NULL for an ordinary message, 'feedback' for one sent from the lab
--   origin     for feedback, the lab page it was sent from, as the page names itself ("Halo picker")
ALTER TABLE messages ADD COLUMN person_id TEXT;
ALTER TABLE messages ADD COLUMN kind TEXT;
ALTER TABLE messages ADD COLUMN origin TEXT;
