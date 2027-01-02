# API reference

For anyone calling or changing the expense API. Paths are under `/api/expenses`. This page covers the read routes, the
transaction bulk routes, where bounds and costs matter, and what a wealth account delete answers. The other write
routes (accounts, categories, flags, labels, settings and the rest) sit next to their data in
[`functions/api/expenses/`](../functions/api/expenses/). How the routes
fit together is in [SCALING.md](./SCALING.md).

## Conventions

- **Owner.** The owner is the Cloudflare Access email of the session, never a request value, and every statement is
  scoped by it. No email is a 401. An email that is not allowed, or lacks the `expenses` group, is a 403. On a host in
  `SESSION_HOSTS` the owner comes from the app's own session instead, and a write may be a 402 ([SIGN-IN.md](./SIGN-IN.md)).
  The `/api/auth/` routes and the status answer are there too; `/api/store/` is in [SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md).
- **Errors.** The body is `{ "error": "<message>" }`. A request the caller can fix is a 400. That includes an unknown,
  repeated or unreadable query parameter: a misspelt filter that was ignored would answer with every row. Anything
  unexpected is a 500 with a fixed message, and the cause goes to the log.
- **Writes.** A request with a body must send `Content-Type: application/json`, or it is a 415; the receipt upload, which
  is multipart, is the one exception. A write the browser marks `Sec-Fetch-Site` as anything but `same-origin` or
  `none` is a 403, which includes `same-site`, the value a sibling subdomain sends. Both are refused before the person
  is identified, and before anything is read or written. A response that sets no `Cache-Control` gets
  `private, no-store`, and every response gets `X-Content-Type-Options: nosniff`.
- **Bounds are refused, never cut.** A request over a bound is a 400 that names the bound, because a client that
  silently received part of a month would add up the wrong total. The bounds are conservative, not derived from a
  deployed Worker: raise one only after measuring CPU on a deployed Worker.
- **Rows visited.** A transaction is read together with its account row, its statement row and its label links, and each
  label is looked up by key, so a read of n transactions visits about 3n to 5n rows, whatever number of labels the owner
  has (3n when few rows carry a label, 5n when four in ten carry one to three). D1 bills the rows visited, not the rows
  returned. A cost below that says "rows returned" means this, plus any rows a filter rules out on the way.
- **Conditional reads.** The reference, months, cube, series, usage and receipt list routes send a weak
  `ETag` and `Cache-Control: private, no-cache`. A matching `If-None-Match` gets a 304 after two rows are read, before
  anything else runs. The tag is built from the owner's revision token, which every write replaces
  ([decision](./decisions/revision-token-and-etag.md)). A computer's session gets [`no-store`](./SIGN-IN-BROWSER.md#what-the-browser-itself-keeps) from every route.
- **Tags.** `W/"<token>-<budget month>-<part><PARTS_FORMAT>[-<from>..<to>]"` (one transaction's receipt list ends
  `-txn<id>`), so a tag held for one range never matches another. A change to a response's JSON shape moves the format number in
  [`datasetEtag.ts`](../functions/_shared/datasetEtag.ts).
- **`revision`.** A part's body starts with the token it was read under. Two responses with different `revision`s were
  read from different states of the ledger, so fetch again.
- **Write receipts.** A write that worked answers with `x-revision-before`, the token the ledger had when the request
  began, and `x-revision-after`, the token it has now. `after` is left out when another write began or ended during the
  request, and `before` when the owner had no token. A failed write sends neither. A client that holds the `before`
  revision and applies the write itself may hold `after` from then on; anything else reads again.

## GET /reference

The reference tables, the pinned rows and what the ledger holds. Parameters: none. Code:
[`reference.ts`](../functions/api/expenses/reference.ts).

- Response: `revision`; `reference` (every dataset table except transactions and receipts); `pinned` (rows that stay
  real at any age: investments, rows with a plan, flag or settlement, the rows another row was settled by, and payments
  with a covered count); `attachmentCounts` (`{ transactionId: receipts }` for pinned rows that have any); `months`
  (every budget month with a row, cancelled rows included, oldest first); `rowsPerMonth`; `rowCount`.
- Bounds: none. Tag part: `reference`.
- When the tag misses it runs the installment backfill and reads the revision again, so a backfill that inserted rows is
  already in the tag and in `revision`.
- Cost: the reference tables, one row per pinned row (through `idx_txn_pinned`, visited as under Conventions), and one
  index entry per transaction for the month counts, since a count is billed as a scan.

## GET /transactions/months

Every real row whose budget month is in a range, newest first. Code:
[`months.ts`](../functions/api/expenses/transactions/months.ts).

- Parameters: `from` and `to`, budget months as `YYYY-MM`, both required and inclusive.
- Response: `{ revision, from, to, transactions, attachmentCounts }`. Rows are as the dataset carries them, with
  `labelIds` ascending.
- Bounds: 24 months and 5,000 rows (`MAX_ROWS_MONTHS`, `MAX_ROWS_PER_REQUEST` in
  [`ledgerParts.ts`](../src/domain/data/ledgerParts.ts)). A month with more than 5,000 rows can only be read through the
  list with a `month` filter.
- Errors: 400 for a missing, malformed, reversed or too wide range, or a range over a bound.
- Tag part: `months` plus the range. It runs no backfill, so in a new budget month a due instalment is missing here
  until the reference has been read.
- Cost: about one row visited per row returned, plus two for each label it carries and one for each receipt. A row's
  account and statement are not read per row, as they are under Conventions. Two small reads come in the same batch and
  the Worker works each status out from them: the accounts, and the paid statements of those accounts in the range
  (`paid` is not part of the key, so every statement in the range is visited and the unpaid ones are dropped). The
  accounts table has no index on the owner, so it is scanned in full, and twice, because the statements read lists the
  owner's accounts first; each scan covers all owners' accounts, a handful. The read stops after 5,001 rows, so a range
  that is too big costs the bound and not the range.

## GET /cube

The per-month sums of the unpinned rows in a range. A cell is one (budget month, account, category, type, cancelled,
sign) with the summed cents and a row count; a month of only cancelled rows, or a sum of zero, still has its cell, and
pinned rows are in no cell. Code: [`cube.ts`](../functions/api/expenses/cube.ts).

- Parameters, errors and tag as for months, with part `cube`. Bounds: 120 months and 10,000 cells. Response: `{
  revision, from, to, cells }`. No backfill.
- Cost: an index entry and a row for every row in the range. The cube saves Worker CPU and bytes, not D1 reads.

## GET /attachments

The receipts of one transaction, oldest first, or of every transaction the caller has when none is named. Code:
[`attachments/index.ts`](../functions/api/expenses/attachments/index.ts).

- Parameters: `transactionId`, optional. Without it the answer is every receipt the caller has, by transaction and then
  id, which is what a screen that needs them all asks for (the storage meter). A
  non-positive or non-integer id is a 400. A transaction that is not the caller's has no receipts as far as the caller
  can tell.
- Conditional like the ledger parts: a weak `ETag` from the owner's revision token (scoped to the transaction when
  `transactionId` is given), `Cache-Control: private, no-cache`, and a 304 after two rows are read when `If-None-Match`
  is current. The body stays a bare array. Cost of a 200: the receipt rows asked for. Without a `transactionId` that is
  every receipt the owner has, which the owner's storage quota bounds (2 GB by default, roughly 10,000 receipts).

## GET /transactions/list

Keyset pages of the owner's transactions. Code: [`list.ts`](../functions/api/expenses/transactions/list.ts).

- Parameters: the filter, one parameter per field of `TxnFilter` (`month`, `dateFrom`, `dateTo`, `categoryId`,
  `accountId`, `type`, `status`, `flagId` as an id or `none`, `labelIds` comma separated with at most 100 and any one
  matching, `query`, `amountMinCents`, `amountMaxCents`, and `queryAmountFromCents` with `queryAmountToCents`), `limit`
  (1 to 200, default 50) and `cursor`.
- Response: `{ items, nextCursor }` in `date DESC, id DESC` order. `nextCursor` is null on the last page. Rows are as
  the dataset carries them. Statement-payment rows are synthesized by the client and are not served.
- Paging is by position. A cursor is the last row of a page and a digest of the filter, as base64url JSON, and the next
  page is the rows strictly after it, so a row inserted or deleted between two fetches never repeats or hides one that
  was there throughout. A changed filter or an edited cursor is a 400. The digest is not a signature and carries no
  owner.
- Differences from the engine's filter: search uses `instr`, so `%` and `_` are plain characters and D1's 50-byte `LIKE`
  cap does not apply. Search text is at most 200 characters and holds at most 8 different non-ASCII letters, because
  SQLite lowers only ASCII and each such letter's capital has to be folded by hand (`CAFÉ` matches `café`). Letters
  whose capital is not one character that lower-cases back (`ß`, final sigma, the Kelvin sign, `İ`) are not folded. A
  row whose account is missing counts as posted even when cancelled.
- Not conditional, and never cached: `Cache-Control: private, no-store`. Cost: the rows returned (visited as under
  Conventions) plus any the filter rules out on the way; it stops at the limit.
- `GET /transactions/recent?limit=` ([`recent.ts`](../functions/api/expenses/transactions/recent.ts)) answers `{ items }`:
  the rows saved last, highest id first, whatever their date, `limit` of them (1 to 50, default 8). Ids only grow and the
  database sets `created_at` on insert, so no creation time is read. Not cached. Cost: `limit` rows off the owner index.

## GET /transactions/summary

Count and net spend for a filter. Code: [`summary.ts`](../functions/api/expenses/transactions/summary.ts).

- Parameters: the list's filter. `limit` and `cursor` are a 400.
- Response: `{ revision, count, capped, netSpendCents }`. `revision` is the owner's token read before the count, and a
  bulk edit on this filter names it as `expectedRevision`. `count` stops at 1,000 and `capped` says there were more.
  `netSpendCents` is exact over every match.
- Never cached: `Cache-Control: private, no-store`.
- Cost: the token is two rows. The count reads at most 1,001 matches. The exact net spend reads every row the filter
  cannot rule out by index, so an unfiltered summary reads the whole ledger (about one dataset load) and a month or date
  range reads only that range.

## GET /transactions/:id

One transaction as the dataset carries it. Code: [`[id].ts`](../functions/api/expenses/transactions/%5Bid%5D.ts). A row
that is not the caller's is the same 404 as a missing one. A non-positive or non-numeric id is a 400. Cost: one row, plus
its account, statement and label lookups.

## GET /series

Every recurring series of the owner over the whole history, newest first. Code:
[`series.ts`](../functions/api/expenses/series.ts).

- A series is three or more rows that share a normalized description, account, category and type, leaving out cancelled
  rows, blank descriptions and instalment-plan payments. Parameters: none.
- Response: `{ revision, series }`. A series carries the newest row's label, amount, account, category and type; its
  newest 5 dates; the gaps in days between every older pair, ascending; every distinct budget month; the budget
  offsets of its newest 3 rows; and the amounts of its newest 3 rows, oldest first. That is all the recurring detectors
  and the review of captured payments read. Rows logged after `revision` are not in it.
- Errors: 503 with `Retry-After: 1` while rows still wait for their `description_norm` (the first requests after
  migration 0038). Each retry gets further.
- Tag part: `series`. No backfill, since a plan's payments are not part of a series.
- Cost: every counted transaction is read on each tag miss, and every write is a miss. The read is one statement that
  walks the owner's rows in index order, so a transaction costs about one row read, and the Worker groups them. An
  unchanged ledger is a 304 at two rows, so fetch it when a screen needs it, not after every write.

## GET /descriptions/suggest

Descriptions that start with what was typed, among rows booked before a month. Code:
[`suggest.ts`](../functions/api/expenses/descriptions/suggest.ts).

- Parameters: `q` (1 to 140 characters once trimmed, normalized as the browser's index does); `before` (optional budget
  month, only rows booked in earlier budget months count, so a client sends its oldest held month and the two sides are
  every row with none in both; a date is a 400); `limit` (1 to 25, default 8, decimal digits only); `locale` (a language
  tag that letters sort by, so send the browser's own; absent, the Worker's own is used; a tag the server has no rules
  for is a 400).
- Response: `{ items, tooBroad }`. Each item is a description as its newest row speaks for it: `label`, `template`
  (`type`, `categoryId`, `accountId`), `date` and `id`. Cancelled and blank rows are out. Order is the browser index's
  `key` order (the collator over the normalized text), not the order the browser lists in: it finds the text anywhere
  in a description and lists by use, and `mergeDescriptionMatches` joins this answer (the first `limit` of the prefix
  range, counted as unused) to its own matches in that order, so a client asks with the limit it lists.
- A prefix that matches more than 500 different descriptions of the owner, whatever their status or month, is a 200 with
  `tooBroad: true` and no items. It is an ordinary answer for a letter or two of typing: keep the local matches and ask
  again when more is typed.
- Errors: 400 for any other parameter; 503 with `Retry-After: 1` while `description_norm` is being filled.
- Caching: `Cache-Control: private, no-store`, since a request is one prefix and the answer follows every write.
- Cost: one index seek per matching description and one more for its newest eligible row, so a few rows per description
  plus that description's rows inside the client's window. It does not walk every row that starts with the prefix. The
  Worker sorts at most 500 strings, and a `tooBroad` answer builds no collator and sorts nothing.

## GET /usage

How many records name each category, account, flag and label. Settings shows the counts and asks for a reassignment
before a delete. Code: [`usage.ts`](../functions/api/expenses/usage.ts).

- Response: `{ revision, categories: [{ id, transactions, plans }], accounts: [{ id, transactions, plans, statements }],
  flags: [{ id, transactions }], labels: [{ id, transactions }] }`. Every record is listed with zeros, ascending by id.
  Transactions count at any status, cancelled rows and instalment payments included, and once per label.
- A category or account with all counts zero deletes outright. One with any count is refused with a 409 unless the
  request names a `reassignToId`. Deleting a flag or a label clears its links instead.
- Tag part: `usage`. It runs the installment backfill on a miss, because a plan's payments are transactions that name a
  category and an account.
- Cost: one pass over the owner's transactions. D1 billed about two rows read per transaction plus about two per label
  link when measured.

## GET /export

One chunk of one table of the owner's ledger as NDJSON, for the CSV export and the backup. Code:
[`export.ts`](../functions/api/expenses/export.ts).

- Parameters: `table` (one of `EXPORT_TABLES`, listed in restore order in
  [`exportTables.ts`](../src/domain/data/exportTables.ts)), `after` (the position to start from, absent for the first
  chunk) and `limit` (1 to the table's bound, default the bound). A position is the id, a month for `cashActuals` or
  `accountId:month` for `accountStatements`, and carries no owner. `settings` has one row and no position.
- Response: one JSON row per line, in primary-key order, as the dataset carries it (a transaction with its derived
  status and ascending label ids, a check-in with its entries, an attachment as metadata only). Headers:
  `X-Export-Table`, `X-Export-Format`, `X-Export-Revision` and, while the table has more rows, `X-Export-Next`, which is
  the next `after`. Follow it until it is absent, for every table, to read the ledger.
- Bounds: 5,000 rows for transactions and attachments, 500 for check-ins, 1 for settings and 1,000 for the rest. A
  larger `limit` is a 400, never trimmed. An unknown table or a position that is not one of that table's is a 400.
- Caching: `Cache-Control: private, no-store`. A walk is not a snapshot. `X-Export-Revision` is the token read before
  the rows, so a reader that needs one consistent state compares it across chunks and starts again when it moved.
- It writes nothing and does not run the installment backfill, so an instalment that has fallen due and not yet been
  created is not in an export. Cost: the chunk's rows plus one, read in primary-key order with no sort, and visited as
  under Conventions.

## Bulk transaction routes

`POST`, `PATCH` and `DELETE /transactions/bulk` are in [`bulk.ts`](../functions/api/expenses/transactions/bulk.ts) and
`POST /transactions/bulk/labels` in [`bulk/labels.ts`](../functions/api/expenses/transactions/bulk/labels.ts), the
single-row routes beside them. `POST /transactions`, `/transactions/bulk`, `/transactions/with-plan`, `/transactions/:id/plan`, `/installment-plans` and the To review submit take an `Idempotency-Key` (16 to 64 letters, digits, `-`, `_`; else a 400): a repeat saves nothing and gets the first one's answer, and a key with other content is a 409 with `code: "saved-differently"` and the row, rows or plan in `saved` ([decision](./decisions/save-once.md)). `POST /transactions/with-plan` takes `{ payment, plan }`, a new payment that names no plan and the new plan it is an installment of, and saves both or neither. It answers 201 with `{ transaction, plan }`, where `plan` is null for a repeat whose payment is on none by then.

- **`POST /transactions/bulk`** with `{ transactions: [...] }` answers 201 with `{ created, transactions }`. The whole
  batch is validated before anything is written and a bad row is a 400 that names it ("Row 7: ..."). With a key the
  rows go in one batch, and a `planId` among several is a 400. With none they go in one at a time, since a plan-linked row reads the index of the row before it.
- **`PATCH /transactions/bulk`** takes rows by id or by filter. `patch` may hold `categoryId`, `accountId`, `type`,
  `date`, `budgetMonth`, `flagId`, `settledBy` and `description`, and at least one.
  - By id, `{ ids, patch }` answers `{ updated, transactions }`. A reimbursement that would settle a row already settled
    by another is a 409.
  - By filter, `{ filter, expectedCount, expectedRevision, patch }` answers `{ updated }`, with no rows sent back. The
    filter is a `TxnFilter` as JSON, validated as the list's is. `expectedCount` and `expectedRevision` are the `count`
    and `revision` that `GET /transactions/summary` gave for that filter. Both the count and the matches are at most
    1,000 (`MAX_FILTER_EDIT_ROWS`, the summary's count cap), and more is a 400, never cut.
  - A filter edit is a 400 for an invalid body, filter or patch, a patch that names another owner's account, category,
    flag or payment, and a type change that would leave a withdrawal on an expense. It is a 409 if anything was written
    to the ledger since that revision (an edit in another tab counts), if the filter now matches another number of rows,
    if a row is settled by another payment, or if a row changed between the check and the write. The batch starts with a
    guard that fails unless exactly the ids that were read still match, so nothing is written when the ledger moved. A
    refused request still moves the revision, as every write request does, so look again before retrying.
- **`POST /transactions/bulk/labels`** adds labels and keeps the labels rows already have (the single-row `PUT` replaces
  the set). Rows are given by `{ ids, labelIds }` or by `{ filter, expectedCount, expectedRevision, labelIds }`, with
  the filter refusals above. It answers `{ matched, added }`: the owner's rows reached (an id that is another owner's,
  or missing, is not counted) and the label links that were new. A label that is not the owner's is a 400. A request
  names at most 20 labels and adds at most 5,000 links (rows times labels), because each new link writes a row in the
  table and in three indexes against the written-row allowance (100,000 a day on the Free plan).
- **`DELETE /transactions/bulk`** with `{ ids }` answers `{ deleted, requested }`. The ids are checked before anything is
  read or removed. The rows, their receipt rows and label links then go in one batch, and `settled_by` is cleared on any
  row a deleted payment had settled. A plan on a deferred account goes with its last payment, also when `PATCH /transactions/:id` takes that one off it. The receipt files are removed after that, best effort, so a refused or failed
  delete never costs a file (receipts are in no backup), and a file the bucket then fails to delete is left behind and
  costs only space. `DELETE /transactions/:id` does the same. It answers `{ ok: true }` for a row that is already gone or
  is not the caller's (the two look alike), because the browser repeats a delete whose answer it never saw. There is no
  filter form ([decision](./decisions/no-filter-based-delete.md)).
- **A budget month holds at most 5,000 rows** (`MAX_ROWS_PER_REQUEST`, every row `GET /transactions/months` returns
  for it). A write that would pass that is a 409 naming the month, with nothing written: "March 2027 already has 5,000
  transactions, the most one month can hold" from `POST /transactions`, `PATCH /transactions/:id`,
  `POST /transactions/with-plan`, `POST /transactions/:id/plan` and the To review submit, and "This would put more than 5,000 transactions in March 2027, ..." from both bulk routes. An import request
  is checked whole first, so a refused one saves nothing and earlier requests stay saved. A write that adds nothing to a
  month (an edit in place, a delete, a move out) is never refused, so a month over the bound can be emptied, and the
  installment backfill skips a full month without failing the read. The count is read from `ledger_months` in the
  write's own statement or batch ([`monthRoom.ts`](../functions/_shared/monthRoom.ts)): one more row read per row added.
- `ids` holds at most 500 positive whole numbers, sent as JSON numbers (a string or `true` is a 400, never coerced;
  duplicates are dropped), bound as one JSON string because D1 allows 100 bound values per statement.
- `POST /transactions/bulk` takes at most 1,000 rows, and a note is at most 2,000 characters wherever one is written.
  A body of JSON `null` is a 400 on every route that reads one. A JSON body over 256 KiB is a 413, read as it arrives and
  refused without reading the rest; `POST /transactions/bulk` allows 8 MiB, enough for 1,000 rows with the longest notes. The Settings import sends at most 100 rows a request
  (about 600 statements; 1,000 would be 6,000), one after the other. A request that fails after others went through
  leaves those saved, and the import says how many and whether the failed request may have been saved too: a refusal
  (a 4xx) saved nothing, anything else may have, and the app then reads again what it shows, so those rows are listed.
  With Transactions open the list is also read again after every request, back to the depth it was scrolled to. On the
  SQLite stand-in a thousand rows returned 330 rows with the list closed, about 1,400 with it open at the top, and 14,000
  to 52,000 with it scrolled to the end of a ledger of 1,400 to 5,200 rows (statements barely move), so import with the
  list closed.

**Cost in D1 statements**, counted on a real D1 through the real middleware, with its access checks stubbed (about five
more for the owner, an estimate): a create is 6n + 5 for n rows (125 for 20), an edit by ids is 6 at any size for a
category change (the rows are read back in one query with status and labels derived in SQL; counted for 50 rows), and a
delete is 7 for 1 row and for 20. Only the stand-in has counted the edit by filter and the labels route, at 7 and 6
however many rows, and the other patches of an edit by ids: 5 for a description or a date, 7 for a flag and 9 for a
settle. Cloudflare documents a limit of 50 queries per invocation on the Free plan, which was not enforced when probed
([SCALING.md](./SCALING.md#observed-on-a-free-account)). The maintainer's deployment runs on Workers Paid, which allows
1,000 ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). What the counts mean for a large request if
the Free limit is enforced, and how to check again, is in [MEASURING.md](./MEASURING.md#the-50-queries-per-invocation).

## DELETE /wealth-accounts/:id

Answers `{ ok: true, archived }`. An account that check-ins refer to is archived, so their balances stay (`archived:
true`), and any other account's row is removed (`archived: false`). The browser patches its copy of the dataset from
`archived`, so it neither keeps a row the server removed nor drops one the server kept. `ok` is for a bundle cached from
before `archived` existed, and a client that gets no `archived` assumes the account was archived. Code:
[`[id].ts`](../functions/api/expenses/wealth-accounts/%5Bid%5D.ts).
