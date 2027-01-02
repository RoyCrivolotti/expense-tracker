-- The highest number among the payments that were deleted or taken off an instalment plan on a card. The server creates
-- a card plan's payments as they come due and starts after this number, so one that was taken away is not created again.
--
-- Additive: one empty column on `installment_plans`, no backfill. NULL, as on every existing plan, means that nothing was
-- taken away, and the plan goes on as before. Code that does not know the column leaves it alone.
-- Applies before the code that uses it, as the deploy does. On a database without it that code still reads, adds and
-- edits, but refuses to delete a payment or change its plan, and creates no due payments. Run once; ALTER TABLE ... ADD
-- COLUMN cannot be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE installment_plans ADD COLUMN created_through INTEGER;
