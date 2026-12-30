-- How many saves in a row agreed on the type a wording learned, so that one save of another type does not turn every
-- later push of that wording into it (docs/CAPTURE.md, "What it learns"). A purchase saved once as a refund would
-- otherwise make a refund of every purchase after it.
--
-- Additive: one column on `capture_templates`, 0 for every existing row, no backfill. 0 reads as "not settled", so a
-- wording taught before this keeps its type and takes the next save's as it always did, until two saves agree. Only the
-- step that learns from a decision reads and writes it, so it applies before that code, as the deploy does; the list and
-- the capture Worker never touch it. Run once; ALTER TABLE ... ADD COLUMN cannot be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE capture_templates ADD COLUMN type_streak INTEGER NOT NULL DEFAULT 0;
