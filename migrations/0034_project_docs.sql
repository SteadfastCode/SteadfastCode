-- Shared documents (2026-12-23): a page of Markdown on a project that Daniel and the client's people
-- can both read, edit and tick off, like a setup checklist (server/documents.js).
--
--   version     goes up on every change, ticks included; a change names the version it was made to,
--               so two people saving at once can't silently undo each other
--   tasks       how many checklist lines the body has, and tasks_done how many are ticked, counted
--               when it's saved, so the list on the page never has to read the body
--   shared_at   NULL while it's a draft only Daniel sees
CREATE TABLE project_docs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  tasks INTEGER NOT NULL DEFAULT 0,
  tasks_done INTEGER NOT NULL DEFAULT 0,
  shared_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  deleted_at TEXT
);
CREATE INDEX project_docs_project ON project_docs (project_id);

-- The words as they were before each edit, so nothing a person overwrites is lost. Ticks don't add one.
CREATE TABLE project_doc_versions (
  doc_id TEXT NOT NULL REFERENCES project_docs (id),
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (doc_id, version)
);
