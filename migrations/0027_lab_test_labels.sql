-- Several labels on one lab test, like tags (2026-12-01): "Ready for feedback" and something else
-- at once. One more column on lab_tests (migration 0025); the library itself is 0026.
--   labels  a JSON array of label ids from lab_labels, in no particular order (the page shows them
--           in the library's order); '[]' for none; NULL leaves it to the old status column, and
--           that to the build. A row set before this keeps meaning what it did: its status alone.
ALTER TABLE lab_tests ADD COLUMN labels TEXT;
