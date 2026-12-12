-- The tables for the app's own sign-in (Apple and Google), beside Cloudflare Access: people, their sign-ins, sessions,
-- trips to a provider, a per-minute counter for starting a sign-in, and a connection waiting for "which ledger stands".
--
-- A person is a `users` row, and the `owner` their data is keyed by is a function of the row, never a column:
-- `legacy_owner` when it is set, otherwise `u<id>` (src/domain/users.ts). Every ledger that exists today is keyed by an
-- address, so the last statement here gives each of those owners a row that is carried over (`legacy_owner`), free
-- (`free_reason`) and already started (`welcomed_at`). Nothing else ever writes `legacy_owner`, which is what keeps a
-- carried-over ledger's `owner` from being re-pointed; a test fails if any other code writes it.
--
-- Additive: six new tables and one seed into the first of them. No existing table or row changes, and nothing reads the
-- tables yet, so applying it changes no response. The seed names no address: it copies them from the allow-list and
-- from the tables a ledger keeps rows in, and `INSERT OR IGNORE` on the unique `legacy_owner` makes a second run a
-- no-op.
--
-- Applied by the deploy, which records it in _migrations (docs/DEPLOYMENT.md), or by hand with
--   npm run migrate -- <database> --apply

-- AUTOINCREMENT, so a removed person's number is never given to someone else and nothing keyed `u<id>` can change hands.
-- `free_reason` non-NULL is the one mark of free access. `welcomed_at` is when the person started a ledger.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  legacy_owner TEXT UNIQUE,
  email TEXT,
  free_reason TEXT,
  not_entitled_since TEXT,
  welcomed_at TEXT,
  created_at TEXT NOT NULL
);

-- One row per sign-in attached to a person. `provider` has no CHECK, so a new kind of sign-in needs no table rebuild.
-- `handle` is random and is what the page sees; the provider's `subject` never leaves the server. `added_at` is reset
-- on every attach, so the earliest is the person's first sign-in.
CREATE TABLE IF NOT EXISTS user_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  email TEXT,
  email_is_relay INTEGER NOT NULL DEFAULT 0,
  apple_team_id TEXT,
  apple_refresh_token TEXT,
  apple_transfer_sub TEXT,
  added_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_transfer ON user_identities (apple_transfer_sub)
  WHERE apple_transfer_sub IS NOT NULL;

-- A session is stored as the SHA-256 of its cookie, so a copy of the database holds nothing that can be replayed.
-- `user_id` is NULL once the person is removed and only the ended mark is left until `expires_at`.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER,
  provider TEXT NOT NULL,
  surface TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  idle_expires_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT,
  ended_why TEXT,
  proved_at TEXT,
  proved_provider TEXT,
  proved_subject TEXT
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

-- One row per trip to a provider, keyed by the hash of the `state` sent to it. `mode` is written at the start and never
-- changed.
CREATE TABLE IF NOT EXISTS sign_in_flows (
  state_hash TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  provider TEXT NOT NULL,
  surface TEXT NOT NULL,
  phase TEXT NOT NULL,
  nonce TEXT NOT NULL,
  pkce_verifier TEXT,
  challenge TEXT NOT NULL,
  user_id INTEGER,
  session_hash TEXT,
  proved_subject TEXT,
  proved_email TEXT,
  proved_email_is_relay INTEGER,
  proved_refresh_token TEXT,
  resolved_user_id INTEGER,
  handover_hash TEXT UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;

-- Starts of a sign-in counted per minute, per lane and per key. `who` is '*' for a lane's total, or a keyed hash: never
-- an address.
CREATE TABLE IF NOT EXISTS sign_in_attempts (
  bucket TEXT NOT NULL,
  who TEXT NOT NULL,
  minute INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (bucket, who, minute)
) WITHOUT ROWID;

-- A connection of two sign-ins that each have a person, waiting for the choice of which ledger stands.
CREATE TABLE IF NOT EXISTS link_choices (
  ticket_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  other_user_id INTEGER NOT NULL,
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;

-- Every owner that exists when this runs: an active address on the allow-list, and anyone with settings or categories,
-- whether or not they are still on the allow-list. Free, carried over and started.
INSERT OR IGNORE INTO users (legacy_owner, email, free_reason, welcomed_at, created_at)
SELECT email, email, 'founding', datetime('now'), datetime('now') FROM (
  SELECT email FROM allowed_users WHERE status = 'active'
  UNION SELECT owner FROM settings
  UNION SELECT owner FROM categories
) WHERE email <> '';
