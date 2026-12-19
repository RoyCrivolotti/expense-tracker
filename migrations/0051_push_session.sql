-- Which session a device's push subscription was saved in, so that nothing is sent to a device whose sign-in is over.
--
-- The value is `sessions.token_hash`. NULL means no session: every row that exists today, and every device saved where
-- Cloudflare Access decides who is asking. Those are always sent to, as before.
--
-- Not a foreign key, on purpose. A session that ran out is deleted the next time its cookie is seen, and the hash has to
-- stay behind: a hash that names no session means "over", where a NULL put in its place would mean "send for ever".
--
-- Additive: one nullable column and one index, no backfill. Apply it before the code that reads it, as the deploy does.
-- Run as one batch; ALTER TABLE ... ADD COLUMN cannot be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE push_subscriptions ADD COLUMN session_hash TEXT;

-- A new sign-in looks for the devices of the session it replaces.
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_session ON push_subscriptions (session_hash)
  WHERE session_hash IS NOT NULL;
