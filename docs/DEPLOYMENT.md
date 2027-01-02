# Deployment — expense-tracker

For an operator hosting the app on Cloudflare: Pages, D1, Access, migrations, backups and receipt storage.

## Adapting a fork

The repo is deployed from the maintainer's accounts, and several tracked files hold their values. A fork replaces them
before its first deploy:

- `.github/workflows/deploy.yml`, `deploy-dev.yml` and `restore-database.yml`, and `workers/backup-cron/wrangler.toml`:
  the Cloudflare account id, and the D1 database, Pages project and R2 bucket names.
- `.env.example`, `.env.production` and `.env.staging`: the hostnames the app links to, and the Access application and
  staging project names.
- `config/staging-access.json`: every hostname, Access application and Pages project. `config/dev.example.json` and
  `config/backup-alerts.example.json` hold example values for your gitignored copies.
- `package.json`: `migrate:dev` defaults to a dev database name (the `DEV_D1_NAME` environment variable overrides it).
- `scripts/`: the account id as a default in several (`CLOUDFLARE_ACCOUNT_ID` overrides it where a script reads it), and
  database, bucket, project, Worker and domain names in the `setup-*`, `deploy*`, `seed-*`, `bootstrap-allowed-users` and
  `gen-seed-sql` scripts. `scripts/deploy.sh` writes a `_redirects` file that names a hostname.
- `src/config/staging.ts`: the staging hostnames.

`npm run verify` does not check any of this.

## Hostname and DNS (one-time)

The app is one Cloudflare Pages project, named `expense-tracker` unless `EXPENSE_PROJECT_NAME` says otherwise
(`scripts/deploy.sh`). Add `<your-hostname>` as a custom domain on it, and point a CNAME record for `<subdomain>` at
`<your-pages-project>.pages.dev`.

## Cloudflare Access

Add `<your-hostname>` to your Cloudflare Access application. The scripts read the application names from
`config/staging-access.json`, which is tracked and holds the maintainer's names, so replace them first (see Adapting a
fork).

**Authentication only:** set the Allow policy to **Login methods → Google** (any Google account may sign in). The app
enforces who may use the tracker via D1 (`allowed_users`), not per-email Access rules. In the dashboard: Zero Trust →
Access → your application → Policies → Allow → replace email rules with a Google identity provider rule. Or, with a
token that has Zero Trust Access edit scope (the CI `CLOUDFLARE_API_TOKEN` usually works):

```bash
CLOUDFLARE_API_TOKEN=… npm run setup:access-google
```

**Sign out:** Settings links to `/cdn-cgi/access/logout`, which clears the Access session cookie only.
`?redirect_url=<encoded-url>` sets where it lands.

**Signed identity (required):** two variables make every request prove who it is; without them a deployment answers 503 ([ACCESS.md](./ACCESS.md)).

## App access control (D1 and the in-app admin)

The allowlist lives in D1 (`allowed_users`). New users request access in the app, and the owner approves from **Settings
→ Manage access** or `/access/admin`.

1. Run all migrations in order. Access control needs `0005_access_control.sql`, `0006_user_group_grants.sql` and
   `0007_oncall_group.sql`.
2. Copy `config/access.example.json` to `config/access.json` (owner email only).
3. Sync the Pages env: `npm run sync:access-env` (locally from `config/access.json`, in CI from the `OWNER_EMAIL`
   secret).
4. Bootstrap D1 from an existing list, once or when adding emails: `npm run bootstrap:allowed-users` (reads gitignored
   `config/allowed-emails.json`).

The `ALLOWED_EMAILS` Pages env is a bootstrap fallback when `allowed_users` is empty and `ALLOW_BOOTSTRAP=1` is set.
After bootstrap D1 is authoritative. The D1 binding is `DB`, bound to `<your-d1-database>`.

**Owner admin (`/access/admin`):** approve or reject pending requests; toggle **group access** per user (the groups are
in `src/domain/accessGroups.ts`). New approvals get the `expenses` group only, and the expense API requires it
(`user_group_grants`). **Revoke all** removes the user and deletes their expense data, including `goal_scenarios`, and
their receipt files. Daily backups under `{email}/` in the backups bucket are not deleted on revoke (manual cleanup if
needed).

## CI

A push to `main` runs the **Deploy** workflow (`.github/workflows/deploy.yml`). `ci` (verify) and `schema` start
together. `migrate-dev` waits only for `schema`, so a pending dev migration applies even if `ci` fails. `migrate-prod`
waits for `ci`, `schema` and `migrate-dev`, runs only when production has something pending, and then waits for your
approval (see Migrations). The `ship` job runs when `ci` and `schema` succeeded and no migration job failed. It syncs
the access env, deploys the production and staging Pages projects, then the backup cron worker
(`npm run deploy:backup-cron`) and both capture Workers, and fails unless the capture Workers then run the merged commit
([CAPTURE-WORKER.md](./CAPTURE-WORKER.md), "Deploying it"). The migration and `ship` jobs run for `main` only. A pull
request runs verify and deploys a staging preview only (`.github/workflows/deploy-dev.yml`, see [OPS.md](./OPS.md)).

Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_TOKEN_PREVIEW` and `OWNER_EMAIL`. CI uses two Cloudflare tokens (dashboard
→ My Profile → API Tokens), so a pull-request build never sees the main one. Neither has any Access permission; the
token that can write Access stays on the maintainer's machine only.

| Token | Permissions (account scope) | Used by |
| ----- | --------------------------- | ------- |
| `CLOUDFLARE_API_TOKEN_PREVIEW` | Cloudflare Pages: Edit | `deploy-dev.yml`, pull-request previews |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Pages, D1, Workers Scripts: Edit | `deploy.yml`, `restore-database.yml` |

If the token lacks Workers Scripts Edit, `scripts/deploy-backup-cron.mjs` prints "expense-backup-cron: skipped in CI"
and exits 0, so that worker keeps running its old code (the capture steps fail the job instead). Look for that line in
the job's log, then add the scope to the token, or run `npm run deploy:backup-cron` locally with `wrangler login`.

## Migrations

**The deploy applies them.** `schema` reads both databases, read-only, and says what each needs. Dev is migrated
automatically. Production is migrated after you approve it in GitHub (the `production` environment), and only when it
has something pending. Each apply first takes a D1 Time Travel restore point. The code ships only after every migration
it needs has applied and the columns have been checked, and if a database's record cannot be trusted or a migration
fails, nothing ships. So a migration merges, applies, and then the code that needs it ships, in that order. Deploys
queue and are never cancelled, so a migration is not cut off partway, and a production migration left waiting for
approval holds the queue until you approve or reject it.

Because the running code keeps serving while a migration lands, a migration is additions only: a drop or rename ships
once nothing reads what it removes.

By hand, `npm run migrate -- <database>` reports what a database lacks and writes nothing unless given `--apply`. It
exits 0 when the database is current, 1 when migrations are pending and 2 when it cannot trust what it sees (a hole in
the record, an unseeded database, or one it could not read). `npm run migrate:dev` applies what the dev database lacks.
Each file is recorded in `_migrations` by its name without `.sql`. Do not run a file with `wrangler d1 execute` on its
own: it applies the change without the record, and the next deploy tries to apply it again and fails with a duplicate
column.

**Check what a database has before trusting the record.** `_migrations` can be wrong when a file was applied by hand and
never recorded, or recorded without having run. `npm run check:schema -- <db>` builds a database from `migrations/`,
reads the real one's columns, indexes and triggers over wrangler, and lists what is missing with the migration that adds
it, and anything no migration makes. It only reads, exits 1 on a difference and 2 when the database could not be read,
and compares names only. A missing trigger is the one to watch: nothing fails, the table it keeps up to date goes stale.

**A dev database that is ahead of `main`** (a column or trigger `main` does not make) fails the schema job on an `EXTRA`
line and stops every deploy until that migration is merged; an extra index only warns. To try a change in a preview,
apply its migration to dev by hand, but only when its merge is near, and remove it again if the merge does not come.

### If a migration goes wrong

| What happened | What to do | What it costs |
| ------------- | ---------- | ------------- |
| The migration job failed, so nothing shipped | Read the log: the restore point and `npm run check:schema -- <database>` say what state it is in. Fix the migration in a new PR, or finish it by hand. The queued deploy then ships. | Nothing is lost. The database may be partly changed until you do. |
| The migration applied and the new code is broken | Roll the code back: Cloudflare dashboard, Workers & Pages, `expense-tracker`, Deployments, pick the last good one, Rollback (the capture Workers have [their own](./CAPTURE-WORKER.md)). The schema stays as it is. | Nothing is lost, provided the migration only added things. |
| The migration damaged or lost data | Run the **Restore database** workflow (Actions, Run workflow) with the database, the bookmark from the deploy run's summary, and the database name again to confirm. It waits for your approval. | **Every write since the bookmark is lost, user data included.** The workflow records the database's state just before, so running it again with that bookmark undoes the restore. |

The bookmark is on the summary page of the deploy run that applied the migration, under "Restore point", and in the log.
Cloudflare keeps 30 days of history on Workers Paid, where the maintainer's deployment runs, and 7 on the Free plan
([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). After a restore, `npm run migrate -- <database>`
lists the migrations it went back past as pending and the next deploy applies them again, so fix the migration first. The restore command by hand is `npx wrangler d1 time-travel restore <database> --bookmark=<bookmark>`.

### Writing a migration

`scripts/lint-migrations.mjs` runs in the test suite on every migration numbered above 31:

- **Name and number:** `NNNN_lower_snake_case.sql`, numbered upwards with none missing or repeated.
- **Nothing the running code may still read goes away.** `DROP TABLE`, `DROP COLUMN` and `RENAME` need a `-- lint-allow:
  destructive <why>` comment above them. Ship the code that stops using a column first, then drop it in a later release.
- **Backfills are scoped.** An `UPDATE` or `DELETE` with no `WHERE` needs `-- lint-allow: unscoped <why every row is
  meant>`.
- **`IF NOT EXISTS`** on every `CREATE TABLE`, `CREATE INDEX` and `CREATE TRIGGER`.
- **A trigger is one statement,** from `CREATE TRIGGER` to its closing `END;`. The lint, the schema check and the test
  database cut files that way (`scripts/sql-statements.mjs`); quote a column called `begin`, `case` or `end` inside one.
- `npm run verify` checks this page names the latest migration (`scripts/check-migration-docs.mjs`); add a row below.

### Migration tracking (read before re-running anything)

`0020_migrations_table.sql` adds `_migrations(name, applied_at)`, and `npm run migrate:dev` applies only files not
recorded there. This exists because **re-running a migration is destructive, not merely noisy.** `0003_multi_user.sql`
starts with `ALTER TABLE categories ADD COLUMN owner`, which fails with "duplicate column" on an already-migrated
database, and that failure is the only thing that stops it. Past it the file continues into three unscoped `UPDATE … SET
owner = 'owner@example.com'` statements and four `DROP TABLE` rebuilds, which against multi-owner data reassign every
row to the placeholder and drop four tables.  SQLite has no `ADD COLUMN IF NOT EXISTS`, so idempotent SQL cannot fix
this, and not running the file twice is the fix. **Never run `0003` or `0012` through `--command`.**

**Seeding a database that was fully migrated before `0020` existed.** This is deliberately not a migration, because a
brand-new database must execute `0001` to `0019`. Apply `0020` first, then once per such database:

```bash
npx wrangler d1 execute <db> --remote --command="INSERT OR IGNORE INTO _migrations (name) VALUES \
 ('0001_init'),('0002_cash_actuals'),('0003_multi_user'),('0004_default_account'),\
 ('0005_access_control'),('0006_user_group_grants'),('0007_oncall_group'),('0008_goal_scenarios'),\
 ('0009_installment_plans'),('0010_installment_due_day'),('0011_user_preferences'),\
 ('0012_wealth_checkins'),('0013_life_events'),('0014_custom_milestones'),\
 ('0015_transaction_flags'),('0016_transaction_attachments'),('0017_claimant_name'),\
 ('0018_reimbursement_links'),('0019_reimbursable_flags')"
```

It is safe to run twice. Until it is done, `migrate:dev` refuses on either of two signals: a pending file numbered below
the highest recorded one, or an empty record on a database that already has a `transactions` table. Applying `0001`
onward to a populated database would hand it `0003`'s four `DROP TABLE`s.

**If `--file` fails with `fetch failed`, use `--command` for a pending file.** `wrangler d1 execute --file` can fail
with a repeatable `TypeError: fetch failed` on `POST /d1/database/<id>/import`, straight after "Uploading complete",
while `--command` queries against the same database succeed. Node 24 is the suspect, so try Node 22 first. Running the
statements one at a time through `--command` reaches the same end state: strip the comments, run the statements in
order, then record the file. A trigger is one statement: send `CREATE TRIGGER` to its closing `END` as one command, not
cut at the `;` inside it. Only do this for a pending file, since on an applied one it skips past the error that would
have stopped `--file`. It can stop half-applied, so compare the result with `npm run check:schema`.

### Migrations that need more than the deploy

| Migration | What to know |
| --------- | ------------ |
| `0003`, `0012` | Never re-run (above). |
| `0011_user_preferences` | Its last `UPDATE` sets a day-13 budget rollover for the placeholder owner `owner@example.com`. Replace the placeholder with your Access email before applying, or delete the statement to keep calendar months. |
| `0016_transaction_attachments` | Uploads need the `RECEIPTS` R2 binding (`npm run setup:receipts`, below). Without it the upload route answers 503 and the rest of the app is unaffected. |
| `0020_migrations_table` | Seed any database migrated before it (above). |
| `0023_drop_goal_inputs` | Drops a table and a column; the data is gone. |
| `0035_owner_revision` | Creates `owner_revision`. SQL by hand that writes the dataset's tables must also delete the owner's row (below). |
| `0036_transaction_query_indexes`, `0037_pinned_rows_index` | Each index is built by reading every row once and adds a written row per insert against the Free plan's 100,000 a day, so two new indexes make a 5,000-row import write 10,000 more (0037 only for investments and rows tied to a plan, flag or settlement). |
| `0038_description_norm` | See below. |
| `0039_ledger_rollup` | Two tables kept by triggers on `transactions`, filled by one statement each. From then on every insert, delete and edit of a key or amount column writes more rows against the written-row allowance ([decision](./decisions/ledger-rollup.md)). `npm run check:schema` expects the tables and triggers on every database. |
| `0040_capture` | Five tables for bank-push capture: keys (hashed), card map, recognised events, per-day counters of what was dropped, and recommendations. Nothing reads or writes them yet, so applying it changes no response. `npm run check:schema` expects them on every database. |
| `0041_capture_shapes` | New columns on `capture_events` (shape, template, slots, the cleaned `body`, an `outcome`), a `malformed` counter, and the `capture_templates` table. Additive: `body_excerpt` stays, so the capture Worker that is running keeps working until the Deploy workflow replaces it, after the migration. `npm run check:schema` expects them on every database. |
| `0042_capture_merchants`, `0043_capture_grouping`, `0044_push_subscriptions`, `0045_tips_seen`, `0046_capture_amount_minus`, `0047_card_bills`, `0048_same_answers`, `0049_users_and_sessions`, `0050_subscriptions`, `0051_push_session`, `0052_terms_version`, `0053_capture_numbers_index`, `0054_free_month`, `0055_capture_type_streak`, `0056_request_key`, `0057_created_through` | The `capture_merchants` table (what a person calls each merchant their bank pushes name, learned from the payments they add), a `grouped` column on `capture_events` and an index on `recommendations` for joining the pushes of one movement, then `push_subscriptions` (one row per device that allowed notifications: the push service's URL and the two keys a message is encrypted to) and `push_settings` (how each person wants to be told). All additive. The capture Worker writes 0043's column and reads 0044's tables, and the Deploy workflow ships it after the migrations. `npm run check:schema` expects them on every database. Then `0045_tips_seen`, one nullable `settings.tips_seen` column for the first-visit tips a person has put away, kept on the account so a dismissal holds on every device: additive, no backfill, and apply it before the code that saves a dismissal. Then `0046_capture_amount_minus`, one nullable `capture_events.amount_minus` column (whether the bank wrote a minus on a push's amount, so only pushes with the same sign join one recommendation): additive, no backfill, older pushes hold NULL and never stop a join, and the capture Worker that writes it ships after the migration. Then `0047_card_bills`, the `capture_card_bills` table (a person's yes or no, per merchant, to "is this a card bill?") and a `recommendations.not_card_bill` column, 0 for every existing row: additive, no backfill. The list goes on without them on a database that lacks them, but the two card-bill routes and revoking a person need them, so the migration applies before the code, as the deploy does. Then `0048_same_answers`, the `capture_same_answers` table (a person's yes or no to "Same payment?", one row per pair): additive, no backfill. On a database that lacks it, everything goes on as before except the two routes that write it. Then `0049_users_and_sessions`, five tables for the app's own sign-in (people, their sign-ins, sessions, sign-in trips, a counter for starting one) and one row in `users` for each owner that exists when it runs, carried over, free and started. Additive and read by no route yet. Its seed runs once and is the only writer of `users.legacy_owner`, so a database migrated past it never gets rows for owners added later; `npm run auth:check-legacy -- <database>` (read-only, counts only) shows what it left. Run it before approving the migration for production too: it then counts the owners the seed would read, and two of them, owners that differ only by case or spaces and owners that are not an address, should be 0. Then `0050_subscriptions`, the `store_tokens` and `apple_subscriptions` tables for a store subscription: additive, no backfill, and nothing reads or writes them yet. Then `0051_push_session`, one nullable `push_subscriptions.session_hash` column (the session a device was saved in), one nullable `sessions.replaces` column (the session a sign-in took the place of) and an index for each: additive, no backfill, and a NULL row is sent to as before. The push routes and the capture Worker need it, so it applies before them, as the deploy does. Then `0052_terms_version`, one nullable `users.terms_version` column (which version of the terms a person accepted when they started their ledger): additive, no backfill. Starting a ledger and the daily export of the sign-in tables need it, so it applies before them, as the deploy does. Then `0053_capture_numbers_index`, a partial index of the `capture_events` rows that still hold numbers or a card's digits, which the daily clean-up of capture reads instead of every push: additive, no row changes, and the clean-up only runs slower without it. Then `0054_free_month`, one nullable `users.free_month_began_at` column (when Keel's free month began) the `free_month_notes` table (a removed sign-in's month, under a keyed hash, kept a year) and the one-row `free_month_key` (a check value of that key): additive, no backfill. Set the `FREE_MONTH_NOTE_KEY` secret before the deploy that ships the code, or no ledger can be started on a host of the app's own sign-in. Reading a person, starting a ledger, a removal and the daily export need them, so it applies before them, as the deploy does. Then `0055_capture_type_streak`, one `capture_templates.type_streak` column (how many saves in a row agreed on the type a wording learned), 0 for every existing row: additive, no backfill. Only learning from a decision reads and writes it; on a database that lacks it a decision still stands and that step is logged as failed, so it applies before the code, as the deploy does. Then `0056_request_key`, a nullable `request_key` on `transactions` and `installment_plans` (the key of the request that saved the row, [why](./decisions/save-once.md)) and a partial unique index on each: additive, no backfill, and a row without a key is in neither index. The code runs before and after it: on a database that lacks the column, as dev or a preview may, a payment is saved as if no key had been sent, and the log says so. Then `0057_created_through`, one nullable `installment_plans.created_through` column (the highest number among the payments deleted or taken off a card's plan, which the server does not create again): additive, no backfill, and NULL leaves a plan as it was. The code before it runs with the column there. On a database that lacks it, the code after it reads, adds and edits as before, but deleting a payment or changing its plan is refused with nothing changed, and no due payment is created, so it applies before the code, as the deploy does. |

Every other migration needs nothing beyond the deploy. Each file's header comment says what it adds.

**Changing data by hand.** SQL by hand, a data migration or a seed script that writes the dataset's tables has to delete
that owner's revision, or a browser that cached the old data is told nothing changed: `DELETE FROM owner_revision WHERE
owner = '<email>'`. A Time Travel restore needs nothing, because the table goes back with the data it describes.

#### 0038: the stored normalized description

- **Order.** Apply it before the code that writes the column, as the deploy does.
- **Afterwards.** Run `npm run check:schema -- <database>`, which covers the column and its index. Existing rows are NULL
  and the server fills them, up to 2,000 per request (500 a pass, four passes), the first time a route that needs the
  column is read. Until none wait, that route answers 503 with `Retry-After`, and each retry gets further. No response
  carries the column and the dataset revision does not move.
- **Cost.** Building the index writes one row per existing transaction and the fill writes two, so a ledger of about
  33,000 transactions uses a day's write budget for both, and the fill resumes the next day if it runs out. An UPDATE
  that names `description` or `date` rewrites the index entry whether or not the value changed, and the edit form always
  sends both, so every edit writes one more row.  Anything that inserts into `transactions` outside the API has to write
  the column.
- **Half applied.** `ALTER TABLE ... ADD COLUMN` cannot be run twice. If the column is there and the index is not,
  finish by hand and record it: `CREATE INDEX IF NOT EXISTS idx_txn_owner_desc_norm ON transactions (owner,
  description_norm, date)`, then `INSERT OR IGNORE INTO _migrations (name) VALUES ('0038_description_norm')`.
- **Rolling back.** Rolling the code back in Pages is safe for the schema, since the column is nullable. But the
  previous code edits a description without the column, so a row edited while it was live keeps a value that is no
  longer its own, and only NULL rows are filled.  After rolling forward, repair it and then drop the revisions so that a
  browser holding a cached series is told it changed:

```sql
-- every row (the default)
UPDATE transactions SET description_norm = NULL
-- or only the rows updated since the rollback began
UPDATE transactions SET description_norm = NULL WHERE updated_at >= '<when the rollback began, UTC>'
-- then, either way
DELETE FROM owner_revision
```

Use the first, which the next read refills at two written rows each, unless the ledger is too large to refill whole, and
then the second. A Time Travel restore to a point before the migration, with this code live, makes every INSERT and
every description UPDATE fail with "no column named description_norm", so roll the code back first or run `npm run
migrate -- <database> --apply` straight after.

## Receipt storage (R2)

Receipt photos, [cleaned first](./RECEIPT-PHOTOS.md), and PDFs attached to a transaction. Bytes live in R2, and only metadata lives in D1.

1. Enable R2 on the account (already done if backups are running). The capture shortcut has its own bucket, see [APP-FILES.md](APP-FILES.md).
2. Run `npm run setup:receipts`. It creates the bucket `receipts` and binds `RECEIPTS` on production alone, since preview reads the dev database.
3. Redeploy (`npm run deploy`) so the binding reaches the running Functions.

Objects are stored at `{owner-email}/{transaction-id}/{sha256}.{ext}`, plus `…_thumb.jpg` for raster images, under
server-generated keys. Without the binding the app still works: the upload and serve routes answer 503 and nothing else
is affected, which is why the binding is optional in `functions/_shared/env.ts`.

**Cost.** R2's free tier is 10 GB-month of storage, 1M Class A and 10M Class B operations, with no egress charge.
`config/receipt-policy.json` caps one owner at 2 GB (about 20% of the tier, roughly 10,000 downscaled receipts) .
`RECEIPT_MAX_FILE_BYTES`, `RECEIPT_MAX_PER_TRANSACTION` and `RECEIPT_MAX_OWNER_BYTES` override the policy as Pages env
vars.

**Receipts are not in the daily backup.** The D1 snapshot carries attachment metadata, so a restore knows which receipts
existed, but the bytes are not copied: base64 in the JSON snapshot would add about 33% and trip the 5 MiB snapshot
alert. The real risk is an accidental bucket delete, which R2 object versioning addresses, so enable it on the bucket if
the receipts matter.

**Revoking a user** deletes their rows from D1 and then every receipt under `{owner}/` from R2, the ones no row names
included ([how](./SIGN-IN-CHANGES.md#removing-a-person)). The R2 half is best-effort: if it fails the revoke completes and
logs `removal: <n> receipt object(s) of <who> may not be deleted (<reason>)`. Whatever failed, send the same request
again: it deletes what is left. For a person who signed up through the app (`person <number>` in the log) there is no
asking again: delete what is under `u<number>/` on the Cloudflare dashboard, since wrangler cannot list a bucket.

## Scheduled backups (R2)

A daily cron writes each owner's full dataset to R2 as JSON, at `{owner-email}/{YYYY-MM-DD}.json`. Pages has no cron
triggers, so it runs on a standalone Worker (`expense-backup-cron`, in `workers/backup-cron/`), which the `ship` job
redeploys on every merge to `main`.

1. Enable R2 on the account.
2. Run `npm run setup:backups`. It creates the backups bucket (its name is set in
   `scripts/setup-backup-infrastructure.mjs`) and binds `BACKUPS` on the Pages project, production and preview.
3. Deploy the worker with `npm run deploy:backup-cron`, or merge to `main`.

If `setup:backups` ran before R2 was enabled it may have bound `BACKUPS` to a missing bucket and blocked deploys. Remove
the binding with `node scripts/remove-backups-binding.mjs`, deploy, and re-run `npm run setup:backups` once R2 works. If
the Worker's `BACKUPS` binding is missing it logs a warning and skips, without failing the deploy.

**Policy.** `config/backup-policy.json` caps total backup storage at 512 MB (about 5% of the free tier) and keeps 14
days of snapshots, deleting the oldest first when over budget. The Pages env vars `BACKUP_RETENTION_DAYS`,
`BACKUP_MAX_BUCKET_BYTES` and `BACKUP_MAX_SNAPSHOT_BYTES` override it, and the Worker uses the same defaults unless you
add matching `[vars]` in `workers/backup-cron/wrangler.toml`.

**Verify.** Cloudflare dashboard → Workers & Pages → expense-backup-cron → Triggers shows the cron (`0 4 * * *` UTC).
After the first run, check the backups bucket. Restoring, and the resumable form for a large ledger, are in
[BACKUPS.md](./BACKUPS.md), which also covers a merge that leaves this worker undeployed.

**Alerts.** A large snapshot, or bucket usage above 80% of the cap, notifies through the `BackupAlerts` port. Put
recipients in gitignored `config/backup-alerts.json` (copy `backup-alerts.example.json`) and run `npm run
sync:backup-alerts`. It needs Cloudflare Email Sending on your domain and an `EMAIL` binding on the Pages project, and
without one the cron Worker logs the alert to Workers observability.
