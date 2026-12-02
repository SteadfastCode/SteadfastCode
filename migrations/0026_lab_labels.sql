-- The lab's labels (2026-12-01): how finished a test is, as the client reads it on the lab page,
-- kept as a library Daniel edits from the Lab card on /admin instead of two fixed words. Chazz
-- saw "Rough, still changing" and passed the test by, so there is a label for "please look".
--   id    what lab_tests.status (and a build's tests.json) holds; 'rough' and 'ready' are the two
--         the lab began with, kept so every status already set means what it did
--   text  the words on the client's lab page
--   tone  its colour there: 'green', 'gold', 'blue' or 'grey' (the words carry the meaning too)
--   sort  the order the card offers them in
CREATE TABLE lab_labels (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  tone TEXT NOT NULL,
  sort INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

INSERT INTO lab_labels (id, text, tone, sort, created_at) VALUES
  ('rough', 'Rough, still changing', 'gold', 10, '2026-12-01T00:00:00Z'),
  ('feedback', 'Ready for feedback', 'blue', 20, '2026-12-01T00:00:00Z'),
  ('ready', 'Ready for your eyes', 'green', 30, '2026-12-01T00:00:00Z');
