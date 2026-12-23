# Architecture

For a contributor changing the code: the layers, and the rules the code has to keep obeying, each with its reason. The
app is ports-and-adapters (hexagonal): the domain layer knows nothing about D1, HTTP or React, and the UI and Functions
are both adapters around it.

## Layers

| Layer | Location | Depends on | Knows about |
| --- | --- | --- | --- |
| **Engine** (pure compute) | `src/domain/engine/` | Nothing | Money formatting, dates, budget totals, cash reconciliation, transaction status, goals math |
| **Ports** (interfaces) | `src/domain/ports/` | Domain types only | `ExpenseRepository`, `AccessRepository`, `CaptureRepository`, `AuthProvider`, `BackupStore`, `EmailSender`: shapes the UI and Functions code against, never a vendor SDK |
| **Application** (use cases) | `src/domain/application/` | Ports, engine | Orchestration that needs more than one repository call (`installmentPlanService`, `transactionService`, `transactionQueryService`, `ledgerPartsService`, `goalService`, `categoryService`) |
| **Data** (parsing) | `src/domain/data/` | Domain types | CSV import and export parsing, transaction ID helpers: pure, no I/O |
| **Ledger** (pure model) | `src/domain/ledger/` | Domain types, engine | Splitting a dataset into reference data, pinned rows, hydrated months and per-month sums, and assembling the row lists the engines take |
| **Capture** (pure rules) | `src/domain/capture/` | Nothing | Reading bank push notifications with no bank's words: shapes and slots, amounts by their currency marker, dates with offset, replay identity, which pushes are one movement, what decisions teach and what a payment is suggested to become |
| **Adapters, backend** | `functions/_shared/adapters/` | Ports | `d1ExpenseRepository`, `d1AccessRepository`, `d1CaptureRepository`, `r2BackupStore`, `cloudflareEmailSender`, `cloudflareAccessAuth` |
| **Adapters, frontend** | `src/data/`, `src/testing/` | Ports | `apiDataSource` (HTTP client), `csvDataSource`, `inMemoryExpenseRepository` (test double) |
| **Driving side, API** | `functions/api/` | Application, ports | Cloudflare Pages Functions HTTP handlers ([API.md](./API.md)) |
| **Loading** | `src/boot/` | Nothing | The one way to import a file later (`loadPart`), and what the page does when a file does not load, before the app is there too ([the rules](./decisions/files-that-do-not-load.md)) |
| **Driving side, UI** | `src/ui/` | Application, engine, data | React components; no direct D1 or HTTP, always through `src/data/` |

`src/engine/` and `src/types.ts` are re-export barrels over `src/domain/`, and most of what the UI and data layers import
comes through them. Both paths reach the same code. The implementation is always in `src/domain/`, so that is where new
logic goes.

A module path that would climb two folders or more names its file from a root declared once in `package.json`
`"imports"`: `#src/`, `#config/`, `#functions/`, `#workers/`, `#scripts/` and `#fixtures/`, each the top-level folder of that
name. Write the file's own extension (`'#src/domain/engine/money.ts'`, `'#src/engine/index.ts'` for a folder,
`'#src/ui/components/Modal.module.css'`): TypeScript and Node read these exactly, which is what lets Vite, Vitest,
wrangler and the scripts all share the one declaration with no alias of their own. `./x` and `../x` stay relative.
Lint refuses a new `'../../x'`. The Functions name `src/domain` and `config/` the same way (`'#src/domain/…'`,
`'#config/…'`); there are no links into either folder.

## Rules

### Data and tenancy

- **Transaction status is derived, never stored.** `src/domain/engine/status.ts` computes posted, forecast or cancelled
  from the account's settlement and whether its statement for the budget month is paid. A stored status would go stale
  when a statement is toggled, so if you want one, fix the derivation.
- **Every table is keyed by `owner`, and every query filters by it.** The owner is the authenticated email from the
  session, never a request value, a filter or a cursor. A query without an `owner` predicate is a cross-tenant leak. New
  tables and queries follow `functions/_shared/adapters/d1ExpenseRepository.ts`.
- **Currency and number format are display-only.** Amounts are stored as locale-neutral integer cents and never
  converted (`src/domain/engine/money.ts`).
- **The in-memory repository mirrors the D1 adapter.** `src/testing/inMemoryExpenseRepository.ts` is a full test double,
  not a stub. Validation, cascade or unlink behavior added to the D1 adapter is added there too, or tests pass against
  the double while the real backend rejects or corrupts the same input.
- **A referenced category or account is deleted only by reassigning its rows.** One used by a transaction, an instalment
  plan or (for an account) a statement needs a `reassignToId` or an inline create payload, and an unused one deletes
  outright. The reassign and the delete run as one `env.DB.batch(...)`, so a failure cannot leave rows pointing at a
  deleted id. An inline create runs first as its own statement, because D1 cannot use one statement's new id in a later
  statement of the same batch, and it is cleaned up on a best-effort basis if the batch then fails (`deleteCategory` and
  `deleteAccount` in `dbCategories.ts` and `dbAccounts.ts`). Archiving (`active: false`) is unrelated and never blocked.
- **Pickers and reassign targets offer only active categories and accounts**, so nothing new is linked to something
  archived. The one exception is a form's own current value, so editing an unrelated field never breaks the form
  (`src/ui/components/pickerOptions.ts`).
- **A field the running client reads is dropped in a later release.** An installed app keeps its old code until its
  owner taps the update banner, and re-reads the data meanwhile. `GoalScenarioDto` (`functions/_shared/rows.ts`) still
  sends `annualContributionGrowth` as 0 for that reason: without it a client opened before the deploy multiplies
  `undefined` into every projection and the Goals tab shows NaN until reload.
- **Personal data never reaches a tracked file, and new deployment identifiers should not.** The source is public.
  Commit a placeholder (`owner@example.com`) with a comment telling whoever applies the change to substitute the real
  value, and keep real per-deployment config gitignored beside a committed `*.example.json`. `scripts/check-pii.mjs`
  fails `npm run verify` on a tracked email outside an allowlist of exact addresses, and it does not look for deployment
  identifiers. Several tracked files still hold the maintainer's (the Cloudflare account id, database, project and
  hostname names in the workflows, `workers/backup-cron/wrangler.toml`, the `.env.*` files, `config/staging-access.json`
  and some scripts), and a fork has to replace them ([DEPLOYMENT.md](./DEPLOYMENT.md)). New code reads such values from
  config or the environment.
- **A write is checked before it is trusted, and no answer is kept by a shared cache.** Authentication is the
  Access cookie, which a page on another site can make a browser send, so `assertWriteIsSameOriginJson` refuses a write
  from another origin (a sibling subdomain included) or whose body is not JSON, and `withDefaultResponseHeaders` marks
  every answer that does not choose otherwise `private, no-store` (both in `functions/api/_middleware.ts`; [API.md](./API.md)). `public/_headers` gives
  the static files `nosniff`, no framing, a same-origin referrer policy and the Content-Security-Policy
  ([CONTENT-POLICY.md](./CONTENT-POLICY.md)).
- **The person is the one the signed token names.** `resolveVerifiedEmail`
  (`functions/_shared/access/accessIdentity.ts`) takes the email header only if `Cf-Access-Jwt-Assertion` verifies with
  WebCrypto and names the same address. The RS256 check and the cache of published keys live in
  `functions/_shared/jwt/`, which takes the key set and the accepted issuers and audiences as inputs; `accessJwt.ts`
  adds only the email. With `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` missing or unusable every request is a 503; only a
  request to `localhost`, `127.0.0.1` or `[::1]` is identified by the header alone ([ACCESS.md](./ACCESS.md)).
- **The hostname chooses who is asking, before any credential is read.** `resolveIdentity`
  (`functions/_shared/auth/resolveIdentity.ts`) sends a host listed in `SESSION_HOSTS` to the app's own session and
  every other host to Cloudflare Access, and neither path reads the other's credential. With the variable unset nothing
  of the app's own sign-in runs, and `/api/auth/*` and `/api/account/*` are a 404 ([SIGN-IN.md](./SIGN-IN.md)).
- **Entitlement is asked on session hosts only, and a write there is closed unless the person is entitled.** The guard
  (`functions/_shared/entitlement/writeGuard.ts`) has no switch, answers 402 `subscription_required`, and answers 503
  when the entitlement cannot be read. The Access branch of the middleware never calls it, so the old address cannot be
  refused by it. Writes allowed without entitlement are one list, `allowedWrites.ts`. Before either, somebody who has not
  started a ledger is closed out of all but a few routes (`startedGuard.ts`, [SIGN-IN-NEW-LEDGER.md](./SIGN-IN-NEW-LEDGER.md)).
- **On a session host, only the routes in `functions/_shared/auth/publicRoutes.ts` run without a session**: what it
  takes to sign in and the App Store's notices, by exact method and path, and nothing that acts on an account. A
  provider's answer is taken only from its token endpoint, never from what the browser posts, and every callback ends in
  a 303 to a constant address on the request's own host. Apple's two posts, its sign-in callback and its notices, are the
  only ones exempt from the same-origin JSON rule.
- **A notice from the App Store is [never believed](./SUBSCRIPTIONS.md#notices-from-the-app-store).** It only makes Keel ask Apple about a subscription it already holds.
- **A session is made only by redeeming a hand-over** (`functions/api/auth/redeem.ts`), the one place the session
  cookie is set. The hand-over is deleted by the statement that reads it, so every refusal after that spends it.
- **A change to who can get into an account goes through `changeWithProof`** (`functions/_shared/auth/proof.ts`): it
  clears the session's proof in the batch that makes the change, so one proof allows one change. `requireProof` only
  looks, and never replaces it. A route under `/api/account/` takes the session from the middleware, never the cookie.
- **A session is stored as the SHA-256 of its token, and read from the primary.** D1 reads go to the primary unless
  read replication is switched on. If it ever is, session reads must use a D1 session that starts at the primary, or a
  request right after sign-in could miss its own row.
- **A person's `owner` is a function of their `users` row, never a column.** The tables for the app's own sign-in
  (migration 0049) are keyed by person, not by `owner`. `ownerOf` gives the address a carried-over ledger was created
  under, or `u<id>` for anyone who signs up later, and `userKeyOf` reads it back; with `isCarriedOver` and
  `hasStartedLedger` they are the only code that looks at `legacy_owner` or `welcomed_at` (`src/domain/users.ts`).
  `legacy_owner` is set by migration 0049's seed alone (a restore of the sign-in export puts the same rows back). A
  trigger refuses any update of it, and the sign-ins' foreign key (`ON DELETE RESTRICT`) refuses removing or replacing
  a person who still has a sign-in, so the ledger of anyone who has signed in cannot be re-pointed. The database does not refuse a REPLACE on a carried-over row nobody has
  claimed yet, or on a sign-in: the rule against REPLACE below covers those. `scripts/userColumnsGuard.test.ts`
  catches the plain cases of naming the three guarded columns outside their files; it reads text.
- **A person has at most one first sign-in, `user_identities.is_first`, enforced by a unique index.** It is stored,
  never worked out from dates, and nothing but creating a person or claiming a carried-over ledger sets it: a trigger
  refuses an update that sets it, so it is 1 only from the insert that attaches the sign-in.
- **The sign-in tables are updated in place, never written with REPLACE.** SQLite resolves a REPLACE by deleting the
  row that was there, firing no trigger: on `user_identities` it can make another sign-in the first and drop the real
  one, and on a `users` row with no sign-in it can clear `legacy_owner`, with no error. Use `INSERT … ON CONFLICT … DO
  UPDATE`. The guard test refuses REPLACE against the five tables.
- **One function removes people, `removeUser`** (`functions/_shared/auth/removeUser.ts`), and every rule about who may be
  removed is inside it, never in a caller. `scripts/oneRemover.test.ts` fails if another file deletes a person, a
  sign-in or an owner's whole ledger. The order and the rules are in
  [SIGN-IN-CHANGES.md](./SIGN-IN-CHANGES.md#removing-a-person). A new table fails a test until `testing/tablePlaces.ts` has it.
- **A purchase is what Apple answers this server, never what anyone sends it.** The client in
  `functions/_shared/apple/` reads Apple's signed payloads without checking their signature, which is safe only because
  they arrive in the answer to its own signed request to Apple's host. So the reader (`applePayloads.ts`) takes whole
  endpoint answers, checks each against the host that gave it and the app's bundle id, and is imported by the client
  alone; a test fails if anything else imports it. The sandbox is asked only while `APPLE_ACCEPT_SANDBOX` is `1`. The
  in-memory Apple builds only for a request to a local development host (`appleStoreApi`), and a caller with no request
  gets the real client, so no setting can make a deployment believe a purchase nobody paid for. With its settings unset
  the store is off, which is never an error.

### Dataset revision

- **Every write moves the owner's revision, so a matching ETag means nothing changed.** A write that does not move it
  leaves browsers on stale data until the owner's next write. The paths that change the dataset's tables are:
  - `functions/api/_middleware.ts`, which replaces it before and after every request that is not a GET, HEAD or OPTIONS.
    The second replacement also runs when the handler throws or answers an error, since the write may have landed, and
    is retried once. The first one reads the token it replaces in the same batch and hands it to the handler as
    `context.data.revisionBeforeWrite`. A route that takes the revision its user was looking at (`expectedRevision`)
    compares it with that, through `assertRevisionUnchanged`, and never with the table, which by then holds the new
    token. A write that worked answers with that token and the one the second replacement left (`withWriteReceipt`),
    the second only when the token it replaced was the one the first left.
  - `backfillInstallments`, when it inserted rows. It writes during a GET (the reference and usage routes), and
    the backup reaches it through `loadDataset`.
  - `removeUser`, which deletes the row, and anything else that writes those tables outside the API (a seed script,
    SQL by hand, a data migration), which deletes or replaces it, as the generators in `scripts/` do.
  - The one write that does not move it is filling `transactions.description_norm`, because the column is derived from
    `description` and is in no response.
- **A new write route needs nothing, and a new GET route must not write the dataset's tables** apart from those two.
  `datasetRevision.integration.test.ts` derives the write routes from the route files and fails for one with no test
  case.
- **The tag is read before the data it describes.** A write in between leaves the tag older than the data, which costs
  one reload. The other order could pair a new tag with old data and serve it until the next write.
- **A change to a response's JSON raises its format constant**, `PARTS_FORMAT` in
  `functions/_shared/datasetEtag.ts`, or browsers keep the old shape under a tag that still matches.
  `ledgerPartsEtag.test.ts` and the usage and series tests fail when a shape moves without it. The reasons for the design are
  in [the decision record](./decisions/revision-token-and-etag.md).

### Reads that run in SQL

Each of these has a pure reference, and a parity test holds the SQL to it.

- **Paged transaction reads run the engine's filter in SQL.** `filterTransactions` in
  `src/domain/engine/transactions.ts` is the specification, `transactionQuerySql.ts` is the only place a `TxnFilter`
  becomes SQL, and `dbTransactionQuery.parity.test.ts` compares the pages with the engine over random filters and
  awkward rows. A new filter field needs five things: the engine, its SQL clause, the generator in
  `src/testing/randomTransactionFilters.ts`, a validator in `transactionQueryService.ts` and its name in
  `transactionQueryParams.ts`.
- **Every value in SQL is bound, and the number bound per statement is fixed by the statement's shape.** D1 allows 100.
  A list of ids travels as one JSON string read with `json_each` (`functions/_shared/sqlIdList.ts`).
- **No statement that reads a ledger may scan `transactions` or read another owner's rows.** The query-plan tests
  (`*Plans.test.ts`) run each statement through `EXPLAIN QUERY PLAN`, with and without table statistics and among
  several owners, because the planner chooses differently in each. The usage statement groups by `category_id + 0` so
  that the planner cannot pick `idx_txn_category`, which has no owner and would read every owner's rows.
- **The ledger parts are specified by the ledger model.** `src/domain/ledger/partsOfDataset.ts` computes them from a
  whole dataset with `partitionPinned` and `buildCells`, and `dbLedgerParts.parity.test.ts` holds `ledgerPartsSql.ts` to
  that. The pinned rule is written five times: `isPinned`, `PINNED_SQL`, `UNPINNED_SQL`, the predicate of
  `idx_txn_pinned` (migration 0037), which SQLite reads only when a statement has the same terms, and the `pinned`
  expression of the rollup triggers (0039). Changing it means changing all five and adding a migration, because a
  deployed index cannot be edited. Ranges are capped by constants in
  `src/domain/data/ledgerParts.ts` and refused beyond them, never cut.
- **`ledger_cells` and `ledger_months` are written by triggers on `transactions`, from the row's own columns, and nothing
  else writes them.** Nothing may `REPLACE` a row of `transactions`, which deletes without firing the trigger, and a
  migration that rebuilds the table must create the triggers again. `ledgerRollup.integration.test.ts` holds the tables
  to a `GROUP BY` after every write path ([decision](./decisions/ledger-rollup.md)).
- **Every write that adds a row to a budget month or moves one into it checks the month's room** with
  `functions/_shared/monthRoom.ts`, in the same statement or batch as the write, so the app can always read a month in
  one request. A new write path that skips it can make a ledger the app refuses to open.
- **The recurring series are specified by the engine.** `seriesFromTransactions` in
  `src/domain/engine/recurringSeries.ts` reduces what `groupTransactions` builds to what the detectors read,
  `seriesSql.ts` and `seriesFold.ts` are the only places the server reads and groups a series, and
  `dbSeries.parity.test.ts`, `dbSeries.differential.test.ts` and `seriesConsumers.parity.test.ts` hold them and every
  consumer to it. A change to what a detector reads of a series means changing `RecurringSeries`, the SQL, the fold
  and `PARTS_FORMAT` together. The read stays a walk of one index with no sorter (`seriesPlans.test.ts`), because every
  write makes a client read it again.
- **`transactions.description_norm` is the app's normalized description, and every statement that writes a description
  writes it.** SQL that grouped or searched on `lower(trim(description))` would disagree with `normalizeDesc` for "CAFÉ"
  or a tab, so anything that groups or searches by description in SQL uses the column. NULL means "not computed yet": a
  read that groups by it first calls `ensureDescriptionNorm`, which fills a bounded chunk and answers 503 until none are
  waiting. `descriptionNormWrites.test.ts` fails for an INSERT or UPDATE that writes a description without it, in
  `functions/`, `scripts/` or a later migration ([decision](./decisions/stored-normalized-description.md)).
- **Description autocomplete lists by use; the server's answer for older rows is a prefix range in one order.**
  The browser's index (`buildDescriptionIndex`) finds the typed text anywhere in a description and lists those that
  start with it first, the most used first among them, then the most recently used (`compareByUsage`). The server
  (`GET /descriptions/suggest`, `dbDescriptionSuggest.ts`) does not count rows and walks no more than a prefix range,
  so it answers the descriptions that start with the text, in the collator order `src/domain/engine/descriptionSearch.ts`
  holds, which the index's `key` option reproduces so that `dbDescriptionSuggest.parity.test.ts` can hold the SQL to it.
  `mergeDescriptionMatches` joins the two for a window, counting the server's finds as unused; both orders read the
  normalized text and not the label, so a description keeps one key whichever of its rows speaks for it.
- **Usage counts equal what the server's delete check counts.** `usageFromDataset` in `src/domain/engine/recordUsage.ts`
  is the reference, so a record is deletable exactly when its counts are all zero. A new kind of record that can block a
  delete needs a new count in the reference, the SQL and the Settings lists (`dbUsage.parity.test.ts`).
- **The export reads a ledger in chunks of one table, by primary key, and the dataset is its specification.**
  `readExportChunk` backs `GET /api/expenses/export` and, in the same process, the backup (a worker with D1 and R2
  bindings has no Access session to call the route with). `EXPORT_TABLES` is in restore order and `EXPORT_CHUNK_ROWS`
  bounds every table. A new dataset table or column needs a new entry or mapper there and a raise of `EXPORT_FORMAT`. A
  parity test fails when the chunks put end to end stop equalling `loadDataset`'s table.
- **The resumable backup is a bounded walk of the export, and a backup exists when its manifest does.**
  `runScheduledBackup` is the one place that chooses: `runChunkedBackups` when `BACKUP_MODE` is `chunked`, otherwise
  `runAllBackups`, the single-file snapshot, whose calls `backupOldPath.test.ts` pins (a merge redeploys the worker). An
  invocation spends a budget of calls and rows and keeps back what it needs to finish. State is saved only after the
  rows it counts are in a part, and the manifest is written last, so a kill at any point leaves a run the next
  invocation continues. A pass is redone if the owner's revision moved. A new `EXPORT_TABLES` entry needs a row in
  `MAPPERS` in `restoreSql.ts` (the types require it), or a backup would hold rows a restore cannot write. One owner's
  failure never stops the others, and pruning never drops the newest complete backup of an owner who still has data.
  Nothing in the code writes a backup back into a database ([BACKUPS.md](./BACKUPS.md)).

### Bulk writes

- **A bulk write on a filter is refused unless the user's view still holds, and it is one atomic batch.** `PATCH
  /transactions/bulk` and `POST /transactions/bulk/labels` with a filter find the ids with `idsSql` (the list's WHERE,
  capped at `MAX_FILTER_EDIT_ROWS`, the summary's count cap: refused above it and never cut), compare the count and the
  revision, and write through `planBulkUpdate`, which the ids form uses too, so a new rule for a bulk patch goes there.
  The batch starts with a guard (`matchGuardSql`, built on `batchGuard.ts`) that fails unless exactly the ids that were
  read still match, so nothing is written when the ledger moved in between, and a settling batch ends with a second one.
  A settle conflict that appears after the check undoes the batch (409) instead of committing the rows that qualified.
  The filter is validated by `validateTxnFilter`, the validator of the paged reads, and `dbBulkEdit.parity.test.ts`
  holds the SQL to the engine's own filter. The cap is raised only after the rows written per edit are measured on a
  deployed D1. A delete never takes a filter ([decision](./decisions/no-filter-based-delete.md)).

- **A count sent to a client is read, not taken from `meta.changes`.** On D1 it includes the rows the rollup triggers
  write, about three for each row of `transactions`. Read it with a `COUNT(*)` in the same batch ahead of the write, or
  `RETURNING`. `metaChangesUses.test.ts` lists the uses that remain and why they are safe, and fails for a new one.

### In the browser

- **The Transactions list draws only the rows near the screen once it passes 300 rows** (`WINDOW_FROM_ROWS`). Padding
  stands in for the rest, so the page keeps the whole list's length and the sticky day headers still stick. Whatever
  changes a row's height (select mode swaps its markup) has to be part of the `signature` that `TransactionList` hands
  `WindowedGroups`, or heights learned under the old layout carry into the new one. Select-all and a day's checkbox work
  from the data, not the DOM. The browser's Find cannot see rows that are not drawn, and the search box can. The
  geometry is in `src/ui/hooks/windowLayout.ts`.
- **A screen adds amounts from `sumsOf(model)` and lists or searches rows from `model.dataset`.** Only a model that holds
  every row (built from a whole dataset, as tests build one) has the same rows in both, and every ledger the app reads is
  a window, so reading the wrong one is a bug ([two row lists](./LEDGER-MODE.md#reading-in-parts)).
- **A write to rows the browser may not hold is read back, not patched.** The patch functions map only the rows the
  session holds, so `LedgerSession.patch` takes what the write reached
  ([the session](./LEDGER-MODE.md#the-session)).
- **The app reads a ledger in parts and has no other way to open one.** The source the app is given is typed as one
  that serves the parts, so a source that cannot is a type error and not a case the app handles
  ([the start](./LEDGER-MODE.md#the-start)).
- **The installed app opens with no network, and a launch with one still reaches Cloudflare Access.** The service worker
  precaches the shell (`index.html`) with the assets it names, answers a navigation from the network, and answers it with
  the shell only when the network fails or has said nothing for a few seconds ([`src/sw/sw.ts`](../src/sw/sw.ts)). A
  shell that answered first would skip the sign-in Access asks for, and the home-screen app on iOS has a cookie jar of its
  own. The worker never answers an API URL, an Access URL, `/.well-known/`, a [public page](./PUBLIC-PAGES.md) or a request
  of the app for its data, and keeps nothing outside its precache
  ([the choice](./decisions/service-worker-shell.md)).
- **What the browser keeps about a ledger is one person's, because a browser can be used by more than one.** The offline
  copy (`ledger:<owner>` in `ledgerSnapshot.ts`) names its owner and is shown to no one else. It is removed when a read
  of the ledger, at the start or on a refresh, is answered 401 or 403, when the access check refuses the person, when
  the app opens for someone else, and when they sign out. The page cannot read who is signed in, so no copy is shown
  before the server has said, or has had a few seconds to. With no network, or no answer in that time, the access check
  cannot answer, and the app opens on the copy for the person it names, read-only, without
  knowing who is holding the phone: offline nothing can confirm it, so the device's own lock is the only one. Copies
  that name two people open for neither ([Access](./ACCESS.md#with-no-network)). The settings that name what a ledger
  holds (the series stopped, the suggestions dismissed, the setup skipped) are kept under `OWNER_KEYS` plus the account
  (`hooks/accountOwner.ts`), and so is the copy. The account is the address at the old address and never elsewhere,
  where an address can change or be missing: no code keys anything by `email`. What each answer of the app's own sign-in
  does to what is kept is in [SIGN-IN-BROWSER.md](./SIGN-IN-BROWSER.md). What is the device's alone carries no description, amount or name from a ledger: the
  theme, which days are folded and the milestone toggle.
  A receipt already in the browser's cache is shown to whoever asks for its URL on that browser: `max-age` one year,
  accepted. Not on a computer with the app's own sign-in ([SIGN-IN-BROWSER.md](./SIGN-IN-BROWSER.md#what-the-browser-itself-keeps)).

## Size and complexity

ESLint enforces `max-lines: 200`, `max-lines-per-function: 60`, `complexity: 12` and `max-depth: 3` on the TypeScript
under `src/`, `functions/` and `workers/` (see `eslint.config.js`). Tests, config files and `.mjs` scripts are exempt.
The limits are a proxy for "this file or function is doing one thing", so split before disabling.

The files that were already over a size limit when it was switched back on are listed in `eslint.config.js`, each
capped at the size it had, so a listed file cannot grow. Do not add to the lists: a new file or function that is too
long gets split. Lower an entry when its file shrinks, and take the file off the list when it fits.

## Testing

See [TESTING.md](./TESTING.md) for the test pyramid and how to exercise each layer.
