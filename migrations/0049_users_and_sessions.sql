-- The tables for the app's own sign-in (Apple and Google), beside Cloudflare Access: people, their sign-ins, sessions,
-- trips to a provider, and a per-minute counter for starting a sign-in.
--
-- A person is a `users` row, and the `owner` their data is keyed by is a function of the row, never a column:
-- `legacy_owner` when it is set, otherwise `u<id>` (src/domain/users.ts). Every ledger that exists today is keyed by an
-- address, so the last statement here gives each of those owners a row that is carried over (`legacy_owner`), free
-- (`free_reason`) and already started (`welcomed_at`). Nothing else ever sets `legacy_owner`, and a trigger refuses any
-- update of it, which is what keeps a carried-over ledger's `owner` from being re-pointed.
--
-- Additive: five new tables, their indexes, two triggers and one seed into the first table. No existing table or row
-- changes, and nothing reads the tables yet, so applying it changes no response. The seed names no address: it copies
-- them from the allow-list and from the tables the nightly backup lists owners from, and `INSERT OR IGNORE` on the
-- unique `legacy_owner` makes a second run a no-op. Every statement can run again, so a run that stopped part way is
-- finished by running the file again.
--
-- These tables are updated in place and never written with REPLACE: SQLite resolves a REPLACE by deleting the row that
-- was there, which would take a person's first sign-in, or a carried-over row's `legacy_owner`, away without an error.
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

-- The address a carried-over ledger is keyed by never changes, whatever the code asks. The row itself may be removed.
CREATE TRIGGER IF NOT EXISTS users_legacy_owner_fixed
BEFORE UPDATE OF legacy_owner ON users
WHEN OLD.legacy_owner IS NOT NEW.legacy_owner
BEGIN
  SELECT RAISE(ABORT, 'users.legacy_owner never changes');
END;

-- One row per sign-in attached to a person. `provider` has no CHECK, so a new kind of sign-in needs no table rebuild.
-- `handle` is random and is what the page sees; the provider's `subject` never leaves the server.
-- `is_first` marks the sign-in the person was created with (or that claimed a carried-over ledger). It is 1 only from
-- the insert that attaches that sign-in, and decides who may change who gets in; a move to another person sets it to 0.
-- `added_at` is reset on every attach and is shown; it decides nothing. The person must exist, and RESTRICT refuses
-- removing a person who still has a sign-in at the moment of the delete, including the delete inside a REPLACE on
-- `users`, so a sign-in is moved or removed before the person it belongs to.
CREATE TABLE IF NOT EXISTS user_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  handle TEXT NOT NULL UNIQUE,
  email TEXT,
  email_is_relay INTEGER NOT NULL DEFAULT 0,
  apple_team_id TEXT,
  apple_refresh_token TEXT,
  apple_transfer_sub TEXT,
  is_first INTEGER NOT NULL DEFAULT 0 CHECK (is_first IN (0, 1)),
  added_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities (user_id);
-- At most one first sign-in per person. A move that forgot to reset the mark, or a second claim, fails as a whole.
CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_first ON user_identities (user_id) WHERE is_first = 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_identities_transfer ON user_identities (apple_transfer_sub)
  WHERE apple_transfer_sub IS NOT NULL;

-- A sign-in becomes a person's first only when it is inserted as one, never by an update of a sign-in already there.
CREATE TRIGGER IF NOT EXISTS user_identities_first_on_insert
BEFORE UPDATE OF is_first ON user_identities
WHEN NEW.is_first = 1 AND OLD.is_first <> 1
BEGIN
  SELECT RAISE(ABORT, 'user_identities.is_first is set to 1 only when the sign-in is inserted');
END;

-- A session is stored as the SHA-256 of its cookie, so a copy of the database holds nothing that can be replayed.
-- `user_id` is NULL once the person is removed and only the ended mark is left until `expires_at`, so it is set to NULL
-- before the person goes.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users (id),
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
-- changed. The two person columns have no foreign key: a trip lives minutes, and deleting an account is proven by a
-- fresh sign-in whose trip is still on file when the person is removed.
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

-- Every owner that exists when this runs: an active address on the allow-list, and every owner the nightly backup lists
-- (anyone with transactions, categories or settings), whether or not they are still on the allow-list. Free, carried
-- over and started.
INSERT OR IGNORE INTO users (legacy_owner, email, free_reason, welcomed_at, created_at)
SELECT email, email, 'founding', datetime('now'), datetime('now') FROM (
  SELECT email FROM allowed_users WHERE status = 'active'
  UNION SELECT owner FROM transactions
  UNION SELECT owner FROM categories
  UNION SELECT owner FROM settings
) WHERE email <> '';
