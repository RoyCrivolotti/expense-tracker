# Measuring on a deployed D1

For an operator who wants the rows billed per route on a real D1 database. [SCALING.md](./SCALING.md) says what is
still an estimate. `scripts/measure-d1.mjs` runs the real route handlers against the dev database over the D1 REST API,
which reports `rows_read` and `rows_written` for every statement. It cannot measure Worker CPU.

## Rules

- **Never production.** The production database name is refused before any config or credential is read. The target must
  also match `config/dev.json`, end in `-dev`, differ from the production id bound in `workers/backup-cron/wrangler.toml`,
  and match what Cloudflare reports for that id. Anything that writes needs `--write` and `--confirm <database>`.
- **One synthetic owner.** Writes are made as `scaling-check@example.com` (reserved by RFC 2606, accepted by
  `scripts/check-pii.mjs`). Every write must bind it, DDL is refused, and ids start above what each table holds.
- **Small, because the budget is shared.** Cloudflare states the Free plan's daily D1 limits for the account and never
  per database, so they are treated as one budget with production: writing to dev spends it. A run stops at 25,000 rows
  written (15,000 on one day) and 500,000 read in total, and refuses to start if the account has already written 40,000
  or read 1.5M rows that day. The maintainer's deployment runs on Workers Paid, where no daily D1 limit applies and use
  above the monthly allowance is billed ([D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)), so
  there the caps are a precaution. They stay as they are, since a fork on the Free plan needs them. A seeded insert is 8
  written rows (the row and 7 indexes;
  [SCALING.md](./SCALING.md#on-a-deployed-d1) has the other write costs). `plan` prints the arithmetic.
- **Removable by owner.** Cleanup deletes by that owner only, one table at a time.

## What to provide

`CLOUDFLARE_API_TOKEN` (Account, D1, Edit; try a read-only token for the read commands) and `CLOUDFLARE_ACCOUNT_ID` in
the environment, and `config/dev.json`. Optionally Account Analytics Read on the token, so a run can read the account's
use today; otherwise pass `--account-written-today N` from the D1 dashboard. `plan` and the dry runs need nothing.

## Commands

`npm run measure:d1 -- <command>`, with `D` standing for `<your-dev-d1-database>`.

1. `plan --transactions 300`, `seed`, `cleanup`: offline; print the budget and the statements.
2. `check --database D`: read-only. Reports the target, indexes, `sqlite_stat1`, `batch` through the API and today's use.
   Note a Time Travel bookmark first: `npx wrangler d1 time-travel info D`.
3. `snapshot --database D`: read-only; hashes every row that is not the synthetic owner's.
4. `seed --database D --write --confirm D --snapshot <file> --transactions 300`.
5. `measure --database D` (reads), then again with `--write --confirm D` (adds the write routes). The table it prints is
   per route; the `.tmp/scaling/routes-*.json` it saves also has each route's statements, one entry per distinct SQL
   template, with how often it ran and the rows read and written, so a total can be traced to the query behind it.
6. `cleanup --database D --write --confirm D --transactions 300`, then `verify --database D --snapshot <file>`.
7. Repeat with a larger seed on another day, then `compare <run-a> <run-b>` for the growth per 1,000 transactions. It
   assumes the same handlers on both days and extrapolates in a straight line, so read it only for routes whose SQL did
   not change and that are not windowed; the cube, the months and the list pages are not linear.

`.tmp/scaling/stop` ends a run before its next statement. Totals are kept in `.tmp/scaling/spend.json`.

## Verifying nothing else was touched

`verify` requires every owner table to hold no row for the synthetic owner, and the fingerprint of everyone else's rows to
equal the snapshot's (hashes only; nothing is printed). Staging is live, so a difference in `owner_revision` or
`allowed_users.last_seen_at` is not proof of harm. Also compare the spend file's rows written with the dev database's
in the D1 dashboard: a large excess means something else wrote.

## The 50 queries per invocation

The statements each bulk route issues are counted in [API.md](./API.md#bulk-transaction-routes), and Cloudflare
documents a limit of 50 queries per invocation on the Free plan and 1,000 on Workers Paid, which the maintainer's
deployment runs on ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). On the one Free-plan account
where it was probed the limit was not enforced ([SCALING.md](./SCALING.md#observed-on-a-free-account)). If it is
enforced, a create with no key of more than 6 rows would exceed it whichever way a batch counts, because its rows are
inserted one at a time. The app's creates carry a key and save the rows in one batch: they would exceed it at about 35
rows if each statement counts, and at no size if a batch counts as one. An edit by id or a delete is a constant number
of statements. Those thresholds rest on the access checks, an estimate of about five statements. The probe issued 60
queries, so the limit has not been seen to fail or to succeed above 50.

To check again, or on another account, a throwaway draft PR adds a route that runs 60 `SELECT 1` in one `batch()`
(`?mode=batch`) or as 60 separate calls (`?mode=separate`). Batch passes while separate fails at the 51st: a batch counts
as one. Both fail: it counts per statement. Both pass: the limit is not enforced. It writes no rows but needs a deploy.
To check CPU the same way, loop in the route and read the CPU time from the platform's analytics.
