# Staging — expense-tracker

For an operator setting up and using staging. Staging is a second Pages project (`<your-staging-project>`) with its own
D1 database (`<your-dev-d1-database>`), hostname and Cloudflare Access application, so a change can be tried on
Cloudflare without touching production. The setup scripts read the names and hostnames from
`config/staging-access.json`, which is tracked and holds the maintainer's values, so replace them first
([DEPLOYMENT.md](./DEPLOYMENT.md#adapting-a-fork)), and from `config/dev.json`, your gitignored copy of
`config/dev.example.json`.

## One-time setup

### 1. Pages project + D1 binding

1. `wrangler d1 create <your-dev-d1-database>` → copy id to `config/dev.json`
2. `npm run setup:staging-project` (creates the staging Pages project, binds D1)
3. `npm run migrate:dev` (creates the tables), then fill them: with your own ledger
   ([below](#copying-your-own-ledger-to-staging)) or with the demo one ([below](#resetting-staging-to-demo-data))

### 2. Custom domain + DNS

```bash
npm run setup:staging-domains   # registers the domain in Pages and prints the CNAME table
```

Then add the printed CNAME record at your DNS host.

### 3. Cloudflare Access (two applications)

```bash
CLOUDFLARE_API_TOKEN=… npm run setup:access-apps      # create/sync the staging and production applications' hostnames
CLOUDFLARE_API_TOKEN=… npm run setup:access-google -- --app <your-staging-access-app>

```

Token needs **Zero Trust → Access → Edit**. Wrangler OAuth alone cannot do this. If the production application still
lists staging or `*.pages.dev` hostnames from an earlier setup, `npm run setup:access-migrate` removes them.

### 4. Deploy a staging build

```bash
npm run deploy:dev
```

Sign in once at any hostname of the staging Access application; the cookie applies to the others.

## Migrations on staging

A pull request's preview deploy applies no migration and uses the dev database, so a preview of a change that adds a
column fails to save until dev has it (`npm run migrate:dev`). Reading is safe, because a missing column reads as its
default. How the deploy applies migrations, and why a dev database ahead of `main` stops deploys, is in
[DEPLOYMENT.md](./DEPLOYMENT.md#migrations).

## Scripts

| Script | npm alias | Purpose |
| --- | --- | --- |
| `scripts/setup-staging-project.mjs` | `setup:staging-project` | Create the staging Pages project + D1 bindings |
| `scripts/setup-staging-domains.mjs` | `setup:staging-domains` | Register custom domains; print the CNAMEs to add at your DNS host |
| `scripts/setup-access-apps.mjs` | `setup:access-apps` | Sync prod + staging Access apps |
| `scripts/setup-access-migrate.mjs` | `setup:access-migrate` | Strip staging hostnames from the production Access application |
| `scripts/setup-dev-bindings.mjs` | `setup:dev-bindings` | Re-apply D1 bindings on the staging project |
| `scripts/seed-dev.ts` | `seed:dev` / `seed:dev-from-prod` | Replace all of the dev database's data with the operator's own ledger from production ([below](#copying-your-own-ledger-to-staging)) |
| `scripts/seed-demo-staging.mjs` | `seed:demo-staging` | Synthetic demo tenant on the dev database (public fixtures) |
| `scripts/reset-staging-demo.ts` | `reset:staging-demo` | Replace all of the dev database's data with the made-up demo ledger (below) |
| `scripts/gen-demo-ledger.ts` | `demo:sql` | Write that demo ledger as SQL, touching no database |
| `scripts/migrate.mjs` | `migrate`, `migrate:dev` | Check any database against `migrations/`, or apply what it lacks (`migrate:dev`: dev) |
| `scripts/entitlement-free.ts` | `entitlement:free` | Give a person free access or take it back, on any database ([below](#giving-someone-free-access)) |
| `scripts/remove-user.ts` | `auth:remove-user` | Remove a person and everything of theirs, on any database ([how](./SIGN-IN-CHANGES.md#removing-somebody-by-hand)) |
| `scripts/measure-d1.mjs` | `measure:d1` | Measure rows billed per route on the dev D1 as a synthetic owner; see [MEASURING.md](./MEASURING.md) |
| `scripts/deploy-dev.sh` | `deploy:dev` | Deploy to the staging project |
| `scripts/prune-pages-deployments.mjs` | `prune:deployments` | Delete old deployments of a Pages project (dry run unless `--delete`) |

PRs on expense-tracker run `.github/workflows/deploy-dev.yml`.

## Staging demo account

A shared Google account for reviewers, set with `DEMO_EMAIL` (the default is in `scripts/seed-demo-staging.mjs`). Data
lives in `fixtures/demo-staging-expenses.csv` (Jan–Jun ledger) and `fixtures/demo-staging-goal-scenarios.json` (four
saved scenarios).

**One-time / reset:**

```bash
unset CLOUDFLARE_API_TOKEN
npm run seed:demo-staging
```

This allowlists the demo email on the dev database, grants the `expenses` group, and loads synthetic data for that owner
only. Other staging users are untouched.

**Share with visitors:** link to your staging hostname and the demo Google credentials (keep them in a password manager;
never commit passwords).

To use a different demo email: `DEMO_EMAIL=you@example.com npm run seed:demo-staging`.

## Copying your own ledger to staging

`npm run seed:dev` replaces every person's data in the staging database with one person's ledger from production: the
operator's, `ownerEmail` in your gitignored `config/access.json`. No option or variable names anybody else. It is the
reset of the next section with other rows, so it refuses the same things, only reads without `--replace-all-data`, and
takes a restore point of staging before it writes.

```bash
cd <your checkout> && npm run seed:dev
cd <your checkout> && npm run seed:dev -- --replace-all-data
```

- **Whose rows.** Production is only read, one table at a time, and each of those statements names the one owner. A row
  that comes back and is not theirs stops the copy before anything is written. There is no export of the database.
- **Which tables.** `scripts/seedDev/rules.ts` has a rule for each: copied for that owner, or left empty with the reason
  (receipts, capture keys, push devices). A migration that adds a table fails the build until it has one. Who may sign in
  is neither read from production nor changed on staging.
- **On your computer.** The rows are never written to a file, and wrangler's own log is off for these commands.
- Both databases must have the same migrations. A copy that fails partway is put right by running it again.

### Deleting the copies an older version made

`seed:dev` used to copy the whole of production, everybody in it. This deletes all of that from staging. The first
command only reads, and says how many rows would go:

```bash
cd <your checkout> && npm run reset:staging-demo -- --forget-everyone-except <demo account>
cd <your checkout> && npm run reset:staging-demo -- --forget-everyone-except <demo account> --replace-all-data
```

- **Every ledger goes**, yours on staging too, and the demo ledger takes its place.
- **So does every person** but you (`ownerEmail`, or `DEMO_OWNER`) and the addresses you name, separated by commas: their
  place on the allow-list, requests, sign-ins, sessions and subscriptions, whether they came before or with the app's own
  sign-in. They can no longer open staging. Sign-ins under way are dropped for everybody. Production is not touched.
- **Nothing is written on your computer**, so a receipt uploaded on staging leaves its file in the bucket staging binds
  as `RECEIPTS` and no list of it: look there for folders named after an address. The copies themselves brought no files.
- The undo it prints brings everything back, for as long as Time Travel reaches: 30 days on Workers Paid, 7 on Free.
  Cloudflare documents no way to end that sooner.

On the computer that ran the old version, delete `.tmp/prod-dump.sql` in each checkout, and wrangler's logs, which can
hold rows it printed: `rm ~/Library/Preferences/.wrangler/logs/wrangler-*.log` on a Mac. That cannot be undone.

## Resetting staging to demo data

`npm run reset:staging-demo` replaces every person's data in the staging database with a made-up ledger for one owner:
`ownerEmail` from your gitignored `config/access.json`, or `DEMO_OWNER`. The ledger is built from
`fixtures/demo-expenses.csv` and the literals in `scripts/demo/` around today's date: 18 months, the oldest held as
sums, one month much larger than the rest, two cards with paid and unpaid statements, instalment plans, recurring
charges, refunds, an expense claim paid back and one still owed, labels, budgets, three Goals plans at the ledger's own
scale with check-ins, and two payments in To review. No receipts.

Without `--replace-all-data` it only reads: it prints the database's name and the id Cloudflare gives it, lists how many
rows each table holds, and stops. It refuses an option it does not know, production by name and by id, a database other
than the one `config/dev.json` names, a database missing any migration (it never runs one), a table it has no rule
for, and an owner who is not on that database's allow-list with the `expenses` group.

```bash
cd <your checkout> && npm run reset:staging-demo
cd <your checkout> && npm run reset:staging-demo -- --replace-all-data
```

Before it writes, it takes a D1 Time Travel restore point and prints it with the command that undoes the reset:
`npx wrangler d1 time-travel restore <your-dev-d1-database> --bookmark=<bookmark>`. Then it sends the statements in
batches through `wrangler d1 execute --command`, never `--file`, so the Node 24 `--file` failure does not apply. A
batch that fails leaves the database half reset: restore the bookmark, or run the command again.

| Tables | What happens | Why |
| --- | --- | --- |
| `_migrations` | Kept | The next deploy applies nothing twice |
| `allowed_users`, `user_group_grants` | Kept | The same people can still sign in |
| `access_requests` | Kept | Requests waiting in Settings, Manage access. It holds only the email of whoever asked, and emptying it would drop a request nobody has answered |
| Everything else the migrations make (ledger, plans, Goals, wealth, captures, To review, push devices, revisions) | Emptied for every owner | None of the ledger data stays, whoever it belonged to |

The rule for each table is in `scripts/demo/sql.ts`, and a test fails when a migration adds a table without one.
Capture keys and push devices go too, so a capture shortcut or a phone that pointed at staging has to be set up again.
A browser that opened staging keeps its saved copy of the old ledger until it next loads online, so open the site once
on each device after the reset. Deleting a large ledger fires the rollup triggers on every row, a few written rows per
transaction.

### Receipt files left behind

The reset deletes the `transaction_attachments` rows, which are the only list of the receipt files in R2, and never
touches R2 itself. When there are any, it prints how many and, before its first write, saves their keys (and the
thumbnails') to the gitignored `.tmp/staging-receipt-keys.txt`. The keys start with the owner's email.

1. Find the bucket the staging project binds as `RECEIPTS`: Cloudflare dashboard, Workers & Pages,
   `<your-staging-project>`, Settings, Bindings. If it is the production bucket, stop here: staging's rows were a copy
   of production's, so those keys are production's own receipts, and nothing should be deleted.
2. If it is a bucket of its own, delete the files one key at a time:

```bash
cd <your checkout> && while read -r key; do npx wrangler r2 object delete "<staging-receipts-bucket>/$key" --remote; done < .tmp/staging-receipt-keys.txt
```

3. Then remove the list: `rm <your checkout>/.tmp/staging-receipt-keys.txt`.

### Without Cloudflare

`npm run demo:sql -- --today <YYYY-MM-DD>` writes the same SQL to `.tmp/demo-ledger.sql` without touching a database.
The reset also runs against a local D1 with every Cloudflare variable removed:
`npm run reset:staging-demo -- --database demo-local --local <persist dir> --config <wrangler.toml>`. The database there
needs every migration applied and recorded in `_migrations`, and the config only has to name it:

```toml
name = "demo-local"
compatibility_date = "2026-01-01"

[[d1_databases]]
binding = "DB"
database_name = "demo-local"
database_id = "demo-local"
```

## Reading the ledger in parts

The app reads the ledger in parts ([API.md](./API.md)) and builds every screen from them
([LEDGER-MODE.md](./LEDGER-MODE.md)). There is no switch to another way of loading: `?ledger=off`, `?ledger=on` and
`?ledger=shadow` in an address do nothing, and a browser that still holds `expenses-ledger-mode` in local storage from
when they did is not affected by it. If the ledger cannot be opened after a deploy, the way back is Pages' rollback to
the deployment before it.

The Transactions list is read a page at a time from the list and summary routes, and its count says `1000+` once there
are more matches than the summary counts.

## Bringing a removed ledger back

Someone whose account was removed can have their ledger loaded from the backups under their new number, within the
retention period and only under the operator's rules: [BACKUPS.md](./BACKUPS.md#bringing-one-removed-person-back).

## Giving someone free access

The free mark (`users.free_reason`) lets a person write without a subscription. `<userId>` is their number, `users.id`,
and the reason is one lowercase word:

```bash
cd <your checkout> && npm run entitlement:free -- <database> <userId> --reason family
cd <your checkout> && npm run entitlement:free -- <database> <userId> --remove
```

Each prints how much the person has stored, what their row holds and what it would become, and writes nothing (exit 1:
a change is waiting). Add `--apply` to write it; the last line is then the row as the database answered it.

- Giving the mark clears `users.not_entitled_since`, the date the 90 days before removal count from. Taking it back sets
  that date to now, or leaves it clear when a subscription still gives access.
- It refuses (exit 2) to take the mark from a ledger carried over from before the app had its own sign-in, and to do
  anything for a number with no `users` row, a removed person's included.
- A row that changed between the read and the write is left alone: run the command again.
- It does not stop a subscription. Someone who pays Apple and is given the mark goes on paying until they cancel.

## Pruning old deployments

Pages keeps every deployment, and an old one is not dormant: its own `<id>.<project>.pages.dev` address keeps serving the
code it was built from, with the project's current bindings, so the number of reachable old builds only grows.
`.github/workflows/prune-deployments.yml` runs weekly and deletes the old ones from the production and staging
projects, using the token the deploy uses (Cloudflare Pages Edit).

It keeps the newest 10 production and the newest 5 preview deployments by creation date (`KEEP_PRODUCTION` and
`KEEP_PREVIEW` in the script), and in addition:

- the current production deployment,
- the latest successful deployment of each environment, so a rollback target always exists,
- any deployment a custom domain points at, and any still building.

Everything else goes, including the previews of open pull requests that are older than the newest 5 (the preview link in
such a pull request's description then returns 404 until its next push, which deploys a new one). It stops before the
first delete if the listing is incomplete, the response has an unexpected shape, the current production deployment is not
in the listing, or the plan would delete more than 300 deployments from one project (`MAX_DELETE`; a run by hand can pass
`--max-delete`). It only touches the projects in `config/prune-projects.json`, the same list the workflow reads. The log
holds counts and dates, never deployment ids.

The first scheduled run is the Monday after this merges, at 04:17 UTC, and it deletes for real. Do a dry run first (below)
to see how many it will remove.

To see what it would delete, run it by hand, which deletes nothing:

```bash
CLOUDFLARE_API_TOKEN=… npm run prune:deployments -- --project <your-pages-project>
```

Add `--delete` to delete. In GitHub, Actions, Prune old deployments, Run workflow does the same, and lists only unless
`dry_run` is switched off. To turn the weekly run off, disable the workflow (`gh workflow disable prune-deployments.yml`).

## Gitignored local paths

| Path | Purpose |
| --- | --- |
| `samples/` | Personal bank statement samples |
| `reports/` | D1 exports and reconciliation CSVs |
| `.tmp/` | What the demo scripts write, and the receipt keys of a reset |
| `config/dev.json` | Dev D1 database id |
