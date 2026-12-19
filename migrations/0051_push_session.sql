-- Which session a device's push subscription was saved in, so that nothing is sent to a device whose sign-in is over, and
-- which session a sign-in replaced, so that a device is found again when the answer to a sign-in never arrived.
--
-- `session_hash` is a `sessions.token_hash`. NULL means no session: every row that exists today, and every device saved where
-- Cloudflare Access decides who is asking. Those are always sent to, as before.
--
-- Not a foreign key, on purpose. A session that ran out is deleted the next time its cookie is seen, and the hash has to
-- stay behind: a hash that names no session means "over", where a NULL put in its place would mean "send for ever".
--
-- `replaces` is the hash of the cookie the browser still sent when it signed in, or NULL. A browser that never got the
-- answer sends the same old cookie with its next try, which finds the session it never heard of by it. The session it
-- names may be gone, so it is no foreign key either.
--
-- Additive: two nullable columns and their indexes, no backfill. Apply it before the code that reads it, as the deploy does.
-- Run as one batch; ALTER TABLE ... ADD COLUMN cannot be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE push_subscriptions ADD COLUMN session_hash TEXT;

-- A new sign-in looks for the devices of the session it replaces.
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_session ON push_subscriptions (session_hash)
  WHERE session_hash IS NOT NULL;

ALTER TABLE sessions ADD COLUMN replaces TEXT;

CREATE INDEX IF NOT EXISTS idx_sessions_replaces ON sessions (replaces) WHERE replaces IS NOT NULL;
