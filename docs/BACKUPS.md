# Backups — expense-tracker

For an operator who runs the daily backup of a ledger, wants the resumable form for a ledger too big for one invocation,
has to restore, or wants to know what else the daily run does. The schedule, bucket and retention policy are in
[DEPLOYMENT.md](./DEPLOYMENT.md#scheduled-backups-r2).

## Two forms

- **Single-file snapshot** (the default): the whole dataset as JSON at `{owner-email}/{YYYY-MM-DD}.json`, written by one
  invocation. It loads and serialises everything at once, so it is expected to stop fitting in a Worker invocation as
  the ledger grows ([SCALING.md](./SCALING.md)).
- **Resumable backup**: a folder `{owner-email}/{YYYY-MM-DD}/` of `part-NNNNNN.ndjson` files, each line `{"t": table,
  "r": row}` in the shape of the [export](./API.md), a `state.json` while it runs, and a `manifest.json` written last.
  A folder without a manifest is not a backup. The retention policy keeps or drops a folder as a whole.

## The export of who owns what

A ledger backup holds no person and no sign-in, so beside them each day's run writes `_system/{YYYY-MM-DD}/`:
`tables.json` with every row of `users`, `user_identities`, `apple_subscriptions`, `store_tokens`, `free_month_notes` and `free_month_key`, the highest number
ever given to a person, and then a `manifest.json`. It holds email addresses and the providers' ids for people, the same
class of data as the ledgers in the same private bucket. Left out are Apple's refresh token (signing in again gets a new
one), sessions (after a restore everyone signs in again), trips to a provider and the sign-in counters. It is kept,
pruned and measured like an owner's backup, and in the resumable form the day's first run writes it, for 3 of that run's
calls. A ledger stored under the key `_system` is refused and alerted, never written over the export.

## Turning on the resumable form

It runs only when `BACKUP_MODE` is `chunked` (case and surrounding spaces are ignored); unset, or any other value, keeps
the single-file snapshot. An invocation makes at most `BACKUP_STEP_MAX_OPERATIONS` D1 and bucket calls (default 44,
allowed 12 to 46, under the Free plan's 50 subrequests; Workers Paid allows 10,000) and reads at most
`BACKUP_STEP_MAX_ROWS` rows (default 3,000), then saves where it got to. The next invocation carries on, so the worker
needs a trigger that fires several times. In the same commit, in `workers/backup-cron/wrangler.toml`:

```toml
[triggers]
crons = ["*/10 4-7 * * *"]

[vars]
BACKUP_MODE = "chunked"
```

Once every owner has a manifest for the day, the later runs only list the bucket. Do not add the frequent trigger
without the mode (it would rewrite the single-file snapshot every ten minutes), and do not set the mode without it (a
ledger that does not finish in one invocation would never finish).

**Capacity.** A day's backup can hold as many rows as the runs in the window times the rows of a run, all owners
together. The trigger above fires 24 times, from 04:00 to 07:50 UTC, so the default holds 72,000 rows. Every
transaction, receipt row and check-in is a row: a ledger of 50,000 transactions is about 50,300 rows and takes 18 runs
(three hours). The six spare runs cover runs that fail or are missed. They do not cover a write: a write to the ledger
while it is being backed up throws the pass away and starts it again from the first table, so it costs every run
already spent, not one. For this ledger a write after run N finishes the backup on run N + 19, which fits in the 24 only
up to N = 5, so a write before 04:50 UTC is survived. A write after run 6 leaves no backup of that day (the previous
day's stands), and one after run 10 would finish on run 29. A ledger that large needs a longer window (`4-9` gives 36
runs) or a cheaper restart, which is not built.

A run's calls stop at `BACKUP_STEP_MAX_OPERATIONS` whatever the rows, but its CPU time grows with them, and that is what
limits the rows. The default was sized from the JavaScript time on the test stand-in, not from a Worker: about 7 ms at
most for a run of 3,000 rows on a cold start, against the Free plan's 10 ms, so a slower Worker could cut one off. The
maintainer's deployment runs on Workers Paid, which defaults to 30 s of CPU
([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)), but the default stays inside the Free
plan's limits so a fork on it works. After turning the mode on watch the first runs' CPU time in the worker's logs and
lower `BACKUP_STEP_MAX_ROWS` if one is cut off. The next run carries on from the last save either way.

If the ledger is written to during a pass, the pass is thrown away and started again, and the owner is alerted. After
three passes there is no backup of that owner for the day and an alert says so; the previous day's stands. A run left
unfinished from an earlier day is reported once. To go back, remove `BACKUP_MODE` and put the trigger back to
`0 4 * * *`; unfinished folders are pruned with the rest, and a restore still reads both forms.

**A merge does not always deploy the worker.** The `ship` job runs `scripts/deploy-backup-cron.mjs` on every merge to
`main`. If `CLOUDFLARE_API_TOKEN` lacks Workers Scripts Edit, the script prints "skipped in CI" and exits 0, so the job
stays green and the worker keeps its old code and settings. After changing either, check the deployed version under
Workers & Pages, `expense-backup-cron`, Deployments, or run `npm run deploy:backup-cron` with a token that has the
scope.

## When a backup fails

An owner whose backup throws does not stop the others, and neither does the export, which is alerted as the owner
`_system`. Everyone else is backed up, old backups are pruned and the bucket is measured, then the failed owners are
alerted by name and the invocation fails, so the cron run shows as failed. In
chunked mode that clean-up waits until no owner is still waiting for a later run, and a failure that persists is alerted
on every run of the window (up to 24 a day, and one email each), because each run tries the owner again. The bucket
alert is raised on the size before pruning, since after it the bucket is under its cap by definition. Pruning
always keeps the newest complete backup of each owner who still has data, however old and even when the bucket is over
its cap, so a ledger that fails for weeks is not left with none. The backups of someone revoked and purged are not
kept and age out with the rest.

## What the same run clears

After the backup, whether or not it worked, the run clears what an ended [sign-in](./SIGN-IN.md#sessions) leaves behind
(`functions/_shared/endedSignIns.ts`). It is here because this is the one job that runs every day with the database. It
ends no live session, and where only Cloudflare Access decides who gets in it finds nothing to change.

| Row | What happens | When |
| --- | --- | --- |
| A device's push subscription | deleted | 30 days after its session ended, for whatever reason. Until then the next sign-in on that device takes it up again |
| A session | deleted | when its year is up, or with the last push subscription that names it if that is later. Until then a device that holds the cookie can be told that the person signed out everywhere or was removed |
| The proof on a session, with the provider's id for the person | emptied | once it is past the 10 minutes it counts for |
| A revoked capture key | emptied of its name, last use and secret. Its owner and its dates stay, since captured payments name the key | 30 days after it was revoked, for an owner with a Google or Apple sign-in of Keel's own |
| A sign-in that was started and never finished, which can hold the provider's id for the person | deleted | once its 10 minutes are up, or 2 after the provider answered. Starting any sign-in deletes these too |
| A removed sign-in's [free-month note](./SUBSCRIPTIONS.md#the-free-month) | deleted | a year after the removal |

The log gets one line with the counts and nothing about anyone. All of it is one database batch, so a run that is cut
short changes nothing, two at once do the work once, and the next run makes up for a missed one. A run changes at most
5,000 rows of each kind and says when more may be waiting. If it fails the cron run shows as failed, with the day's
backup already written. A row whose date cannot be read is left alone.

### What capture keeps of a bank message

Then it clears what [capture](./CAPTURE.md#what-is-stored) keeps longer than it should (`functions/_shared/captureSweep.ts`),
for everybody, with or without a `users` row. A push's text goes once 60 days have passed since it arrived, with the
payment's copy of it when that copy is the message rather than a shop's name; the payment stays waiting with its amount
and day. A decided payment's numbers and card digits go a day after the decision, which happens only when learning from
it failed. One batch, at most 5,000 rows of each kind, a line of counts. Capture is in no backup, so it runs whether or not
the backup worked: there is nothing a backup could bring back.

### What a removed person left behind

Then it looks for what is nobody's (`functions/_shared/leftBehind.ts`): rows written by a request that had been let in just
before [a removal](./SIGN-IN-CHANGES.md#removing-a-person) and wrote just after it, which would otherwise have an almost
empty backup written for them every day, and photos a removal could not delete (the bucket failed, or the read that
follows the batch did). It deletes them and logs whose they were, by number, and how many of each.

- **Only under `u<number>`, for a number that was given to somebody who has no `users` row now.** Never under an address,
  since a ledger at the old address may have no such row and be somebody's.
- **Tables kept on purpose are left alone.** It reads the tables a removal empties (`auth/personTables.ts`), and a new table
  fails a test until `testing/tablePlaces.ts` says where it belongs.
- **Only after a whole backup.** A row deleted here comes back from that night's backup alone, so on a night the backup
  failed, or a resumable one is not finished, it does not look.
- **It stops, deleting nothing, rows or photos, at more than 5,000 rows or 20 people**, or with nobody in `users`. That is
  no late request: a table of people that is missing some, or a ledger being loaded before its person. The photos are in
  no backup, so they are counted with the rows and kept with them. Find out which first. If it really is what removals
  left, raise `MAX_ROWS` or `MAX_PEOPLE` for one run.
- **It deletes what it counted.** A row written for one of these people between the count and the delete undoes the
  delete, and the next run counts again. A photo saved meanwhile is not among the names it deletes.
- **The bucket must be this database's own.** In one shared with another database, that one's photos can look like nobody's.
  Without `RECEIPTS` bound to the worker it looks for rows alone, and says so.

Rows go first, then photos, so a delete that fails leaves the photos for the next run. A failure shows as a failed cron
run and in the worker's log. Nobody is emailed, as for the rest of this clean-up: the alerts are for backups alone.

### The removal after 90 days

Last, the [daily sweep](./SUBSCRIPTIONS.md#the-daily-sweep) keeps the subscription clocks true and, with
`REMOVE_UNENTITLED=1`, removes whoever has had no access for 90 days; on a night whose backup is not whole it removes
nobody. Its report goes to `_reports/sweep/<date>.json` in this bucket. `_reports/sweep` is not an owner: nothing is
backed up under it and no restore reads it, and the reports age out with the backups (`retentionDays`, 14 by default).

## Restoring

Restoring only produces SQL. `scripts/restore-backup.ts` reads files, never a database or the bucket, so the statements
can be read before anything applies them.

1. Download the backup. For a resumable one, the manifest and every part it lists, to the same paths under `backup/`:
   `npx wrangler r2 object get <bucket>/<owner>/<date>/manifest.json --file backup/<owner>/<date>/manifest.json`. For a
   single-file snapshot, `<owner>/<date>.json` to `backup/<owner>/<date>.json`.
2. `npm run restore:backup -- --dir backup --owner <owner> --date <YYYY-MM-DD> --out restore.sql`. A resumable backup
   is checked against the manifest's part sizes and row counts, and a missing or short part stops it. `--as u<number>`
   is only for [bringing one removed person back](#bringing-one-removed-person-back): it files the rows under that
   person's number and numbers the categories and accounts again. Its first two statements stop the file unless the
   database it is applied to has that person, not a carried-over one, and nothing in their ledger.
3. Apply the file to a new, empty D1 database that has every migration:
   `npx wrangler d1 execute <new-database> --remote --file=restore.sql`. Apply it to the live database only to
   [bring one removed person back](#bringing-one-removed-person-back): anywhere else the rows keep their ids and would
   collide with what is there. Check the result before switching the app's D1 binding to it.

The statements insert in dependency order, and applying them stops at the first row that refers to something absent,
because D1 enforces foreign keys. Receipt files are not in a backup (only R2 holds them): each attachment row comes
back with a key that names nothing, under `restored/`. Timestamps the app never shows (when a label or scenario was
created) start again, and instalments that fell due after the backup are created the next time the ledger is read.

**Who owns what.** A database rebuilt from the backups also needs the [export](#the-export-of-who-owns-what) of the same
day, or nobody's sign-in opens their ledger. Download `_system/<date>/manifest.json` and `_system/<date>/tables.json` to
the same paths under `backup/`, run
`npm run restore:backup -- --dir backup --owner _system --date <YYYY-MM-DD> --out who.sql`, and apply `who.sql` to the
new database beside each owner's file, in either order. Load only the ledgers of people who should be back: a removed
person's folder is still in the bucket, so leave out a `u<number>` that is not in the export and an address that no
longer has access. It is for a new database only: its first statement stops it in a
database that already has a sign-in. A person who was removed keeps their number out of use.

### Bringing one removed person back

For a person whose account was removed, by a stolen phone or by their own regret. The removed `users` row does not come
back and its number is never used again: the person signs in, which makes a new person with a new number, and the old
ledger is loaded under it. Do this only under the operator's rules in [SIGN-IN.md](./SIGN-IN.md#what-the-operator-may-do-and-what-he-never-does),
which allow it only onto the sign-in that was the removed account's first. Backups from before the removal are kept for
the retention period, so it has to be asked for within it.

1. Ask the person to sign in to Keel now, with that sign-in, and to stop at ["A new ledger"](./SIGN-IN-NEW-LEDGER.md): the
   new ledger must stay empty. Then run both checks. They only read. Download `_system/<date>/tables.json` of the day before the removal and find the
   removed account's first sign-in, here by the address they wrote from:

   ```bash
   jq -c --arg email 'person@example.com' \
     '(.users[] | select(.email == $email) | .id) as $old
      | .user_identities[] | select(.user_id == $old and .is_first == 1) | {old: $old, provider, subject}' \
     backup/_system/<date>/tables.json
   ```

   It prints nothing when the address differs, in capitals or because Apple hid it behind a relay address. List
   `.users[] | {id, email}` and the identities instead and pick the likely account: the next check is what decides.

   Then ask the live database who holds that `provider` and `subject` today, with
   `npx wrangler d1 execute <database> --remote --command "<query>"`:

   ```sql
   SELECT u.id AS new_number, i.is_first, i.last_used_at,
     EXISTS (SELECT 1 FROM categories WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM accounts WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM labels WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM flags WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM account_statements WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM cash_actuals WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM settings WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM goal_scenarios WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM installment_plans WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM wealth_accounts WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM wealth_checkins WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM transactions WHERE owner = 'u' || u.id)
     OR EXISTS (SELECT 1 FROM transaction_attachments WHERE owner = 'u' || u.id) AS holds_rows
   FROM user_identities i JOIN users u ON u.id = i.user_id
   WHERE i.provider = '<provider>' AND i.subject = '<subject>';
   ```

   Go on only if there is one row, `is_first` is 1, `last_used_at` (UTC) is within the last few minutes and
   `holds_rows` is 0. Otherwise do nothing.
2. Download the old owner's backup of the day before the removal (the folder `u<old>/`, or for a carried-over ledger
   the address in the export's `legacy_owner`), as under [Restoring](#restoring). Note a restore point
   (`npx wrangler d1 time-travel info <database>`), then build the SQL under the new number and apply it to the live
   database, which is unavailable to the app and to capture while the file runs:

   ```bash
   npm run restore:backup -- --dir backup --owner u<old> --date <date> --as u<new_number> --out restore.sql
   npx wrangler d1 execute <database> --remote --file=restore.sql
   ```

   `--as` numbers the categories and accounts again, since theirs may be somebody else's by now.

   **If the file stops with an error**, it is meant to have written nothing: a local database keeps none of it, and
   wrangler says of a remote `--file` that a failed one returns the database to its original state, which has not been
   tried here. Check by running the query of step 1 again. With `holds_rows` 0, fix the cause and apply the file again.
   `categories.owner` in the error means no person has that new number, and `categories.name` that their ledger is not
   empty. Do not reach for the restore point: it takes the whole database back, undoing everyone's writes since. It is
   the last resort, for rows that stayed and cannot be removed any other way.
3. The person carries on in Keel, confirming the new ledger where the app asks, and sees their ledger. Not everything
   comes back: receipt files were deleted with the account, and capture keys, learned merchants, card mappings and
   notification settings are in no backup, so capture has to be set up again. A free mark is in the export
   (`free_reason`) and is not restored here.

A carried-over ledger that the operator removed from himself is brought back the same way: he signs in, which gives him a
new number, and `--owner` is the ledger's address.

To undo recent writes to the live database, use D1 Time Travel
([DEPLOYMENT.md](./DEPLOYMENT.md#if-a-migration-goes-wrong)). A backup is for a database that is gone, or older than
Time Travel reaches.
