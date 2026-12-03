-- What a person answered to "Same payment?": one row per pair of items they were asked about, yes or no.
--
-- It is the app's memory of a no (the pair is never asked about again), the count of questions about one item (at most
-- two), and the totals Settings shows. An item is a recommendation's id, or `entry:<id>` for a transaction. The lower of
-- the two is `item_a`, so a pair has one row however it was asked. Rows are never rewritten: an answer about a payment
-- that later became one with another is found through the yes that joined them.
--
-- Additive, no backfill: the table starts empty. No owner-scoped statement here, so nothing to substitute. The list reads
-- it and goes on without it on a database that lacks it, as revoking a person does, but the two routes that write it fail
-- until it exists.
--
-- Applied by the deploy, which records it in _migrations (docs/DEPLOYMENT.md), or by hand with
--   npm run migrate -- <database> --apply

CREATE TABLE IF NOT EXISTS capture_same_answers (
  owner TEXT NOT NULL,
  item_a TEXT NOT NULL,
  item_b TEXT NOT NULL,
  same INTEGER NOT NULL CHECK (same IN (0, 1)),
  answered_at TEXT NOT NULL,
  CHECK (item_a < item_b),
  PRIMARY KEY (owner, item_a, item_b)
);
