-- Which version of the terms a person accepted when they started their ledger (`src/domain/terms.ts`). When they did is
-- the start date beside it (0049), which the same statement writes, so there is no second date here.
--
-- NULL for everyone who has not started one, and for every ledger carried over from the old address, which was never
-- started on the screen that shows the terms.
--
-- Additive: one nullable column, no backfill, and no existing row changes. The code that starts a ledger writes it and the
-- daily export of the sign-in tables reads it, so it applies before them, as the deploy does. Run once; ALTER TABLE ...
-- ADD COLUMN cannot be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE users ADD COLUMN terms_version TEXT;
