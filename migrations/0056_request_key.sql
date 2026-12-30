-- The key a page gives a request that adds a payment or an instalment plan, kept with what it saved, so that the same
-- request sent again is answered with that row and saves nothing (docs/decisions/save-once.md). A browser sends a
-- request again by itself when its connection drops before the answer, and a person presses Add again.
--
-- Additive: one empty column on `transactions` and one on `installment_plans`, no backfill. A row saved without a key,
-- as every existing row and every one from an older page or the capture Worker, keeps NULL and is in neither index.
-- Applies before the code that reads it, as the deploy does. The code also runs on a database without it, where it
-- saves as if no key had been sent. Run once; ALTER TABLE ... ADD COLUMN cannot be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE transactions ADD COLUMN request_key TEXT;
ALTER TABLE installment_plans ADD COLUMN request_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_request_key ON transactions (owner, request_key) WHERE request_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_request_key ON installment_plans (owner, request_key) WHERE request_key IS NOT NULL;
