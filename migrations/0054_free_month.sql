-- Keel's own free month: when a person's began, and a note that a removed sign-in had one, so that it is given once per
-- Google or Apple account (docs/SUBSCRIPTIONS.md, "The free month").
--
-- `users.free_month_began_at` is when the month began, set once when the person starts their ledger. It is not the date
-- of that start (0049): somebody who comes back within the year has the month of their first account, not a new one
-- from the day they start again.
--
-- `free_month_notes` is what a removal keeps of a person, on purpose, for a year: per sign-in, a keyed one-way hash of
-- the provider and the provider's own id for the account, when the month began, and the day the note is to go. It has
-- no number, owner or address of anyone, so nothing in it leads back to a person but the same sign-in coming back. The
-- daily clean-up deletes a note on its day. Both its times are the end of their UTC day, so neither matches a person's row
-- or a log line to the millisecond.
--
-- `free_month_key` holds one row, written only into an empty table: a keyed hash of a fixed word under `FREE_MONTH_NOTE_KEY`, written the first time a
-- ledger is started or a person with a month is removed, so that another key, whose notes would never be found, is
-- refused rather than taken. It says nothing of the key itself.
--
-- Additive: one nullable column, no backfill, and two new tables. No existing row changes; NULL is "no month began",
-- which every ledger carried over from the old address keeps. Starting a ledger, a removal and the daily export of the
-- sign-in tables need both, so it applies before them, as the deploy does. Run once; ALTER TABLE ... ADD COLUMN cannot
-- be run twice.
--   npm run migrate -- <database> --apply

ALTER TABLE users ADD COLUMN free_month_began_at TEXT;

CREATE TABLE IF NOT EXISTS free_month_notes (
  account_hash TEXT PRIMARY KEY,
  began_at TEXT NOT NULL,
  delete_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_free_month_notes_delete ON free_month_notes (delete_at);

CREATE TABLE IF NOT EXISTS free_month_key (
  check_value TEXT PRIMARY KEY,
  recorded_at TEXT NOT NULL
) WITHOUT ROWID;
