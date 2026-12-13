-- The two tables of a store subscription: the tokens that tie a purchase to a person, and Apple's latest answer about
-- each subscription. Whether access is free, and since when a person has had none, stay columns of `users` (0049).
--
-- `store_tokens` holds the random UUIDs sent to Apple with a purchase. A person may hold several and the newest is the
-- one handed out. A token belongs to one person, which its primary key is what enforces. `apple_subscriptions` has one
-- row for each of Apple's `originalTransactionId`s, so a subscription is never two people's. `apple_signed_at` is the
-- date Apple signed the answer a row holds, kept so that an older answer is not written over a newer one.
--
-- Neither `user_id` is a foreign key. A removed person's subscription row has to stay, since they may still be paying
-- Apple and a later restore has to find it, and what removing a person does to these rows belongs to the removal
-- itself, so these tables never make one fail. A `user_id` left behind with no `users` row is to be read as nobody's,
-- which is safe because 0049 never gives a number out twice.
--
-- Additive, no backfill: both tables start empty, no existing table or row changes, and nothing reads or writes them
-- yet, so a database without them keeps working. No owner-scoped statement here, so nothing to substitute. Every
-- statement can run again. Neither table is to be written with REPLACE, which would hand a token or a subscription to
-- another person without an error.
--
-- Applied by the deploy, which records it in _migrations (docs/DEPLOYMENT.md), or by hand with
--   npm run migrate -- <database> --apply

CREATE TABLE IF NOT EXISTS store_tokens (
  token TEXT PRIMARY KEY, -- lowercase UUID v4
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_store_tokens_user ON store_tokens (user_id, created_at);

-- NOT NULL on the key because SQLite lets a TEXT primary key of a rowid table hold NULL, any number of times.
CREATE TABLE IF NOT EXISTS apple_subscriptions (
  original_transaction_id TEXT NOT NULL PRIMARY KEY,
  user_id INTEGER, -- NULL once the person is removed
  environment TEXT NOT NULL CHECK (environment IN ('Production', 'Sandbox')),
  product_id TEXT NOT NULL,
  status INTEGER NOT NULL, -- Apple's 1 to 5
  expires_at TEXT, -- of the latest transaction
  grace_expires_at TEXT, -- gracePeriodExpiresDate of the renewal info
  auto_renew INTEGER NOT NULL, -- autoRenewStatus of the renewal info
  in_intro_offer INTEGER NOT NULL, -- the latest transaction is an introductory offer
  revoked_at TEXT, -- revocationDate of the latest transaction
  apple_signed_at TEXT NOT NULL, -- signedDate of Apple's answer
  checked_at TEXT NOT NULL, -- when Apple was last asked
  last_notice_type TEXT, -- the latest notification that led to a check
  last_notice_subtype TEXT,
  last_notice_at TEXT,
  bound_at TEXT NOT NULL -- when the subscription was tied to its person
);
CREATE INDEX IF NOT EXISTS idx_apple_subscriptions_user ON apple_subscriptions (user_id);
CREATE INDEX IF NOT EXISTS idx_apple_subscriptions_expires ON apple_subscriptions (expires_at);
