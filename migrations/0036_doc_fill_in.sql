-- Fill-in-only documents (2026-12-28, Daniel): a shared document can let the client's people tick
-- its boxes and answer its questions without changing its words, which suits a setup checklist
-- better than an open page. 1 keeps the old way (they can edit the words too), so every document
-- already shared stays as it was; Daniel picks the mode when he shares and can switch it after.
ALTER TABLE project_docs ADD COLUMN client_edits INTEGER NOT NULL DEFAULT 1;
