-- The complaints log (2026-12-10, Daniel, from his tech E&O insurance application, which asks for
-- a formal complaint process): every complaint from a client or anyone else, whatever way it came
-- in, with when it was acknowledged and how it was settled. The process is docs/complaints.md; the
-- rules are server/complaints.js and the page is /admin/complaints. Kept here, in the Steadfast
-- Code admin, and not in Plumb, which is the handyman business.
CREATE TABLE complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT REFERENCES projects (id),  -- the client's project, when it's about one
  who TEXT NOT NULL,                         -- who complained, in Daniel's words
  channel TEXT NOT NULL DEFAULT 'email',     -- email | phone | message | in-person | review | other
  summary TEXT NOT NULL,                     -- what the complaint is, in a sentence or two
  received_on TEXT NOT NULL,                 -- the day it came in (YYYY-MM-DD, Daniel's calendar)
  status TEXT NOT NULL DEFAULT 'open',       -- open | acknowledged | resolved | escalated
  acknowledged_on TEXT,                      -- the day Daniel told them he has it
  resolved_on TEXT,                          -- the day it was settled
  resolution TEXT,                           -- what was done, or why it went to the insurer or a lawyer
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX complaints_status ON complaints (status, received_on);
