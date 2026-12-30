# Ledger mode

For a contributor changing how the browser holds and reads a ledger in parts: the start, the session, the lists read in
pages and the writes, with the rules each one keeps. What each route answers is in [API.md](./API.md), and why the design
is what it is in [SCALING.md](./SCALING.md) and [the decision record](./decisions/ledger-model.md). The rules that hold
for the whole app are in [ARCHITECTURE.md](./ARCHITECTURE.md).

**Status.** Ledger mode is the only way the app reads a ledger, and every ledger, whatever its size, is held as a
window: 13 months of rows with per-month sums for the rest, and from the server what a window cannot work out from its
rows (the last section). The path a large ledger depends on is then the one used every day. Until December 2026 a
ledger of up to 10,000 rows was held in full, every month as rows and no sums; that path has been removed, as has the
app that loaded the whole dataset in one request. Going back to either is a revert, not a setting.

History, measured on one laptop before every ledger became a window ([SCALE-PROOF.md](./SCALE-PROOF.md)), against that
app: at 1,000 and 5,000 rows ledger mode read about three times the rows of the whole-dataset load and opened about
twice as slowly. At 10,000 rows a window had a shorter longest main-thread block (55 ms against 158 on the laptop
profile, 87 against 235 on the phone profile) and the same heap, and used less memory from 25,000 rows, but its
Dashboard opened slower than the whole-dataset load until between 25,000 and 50,000 rows. A ledger of 9,978 rows held
in full measured the same longest block as the whole-dataset load (170 ms on the laptop profile, 260 ms on the phone
profile, past the 200 ms line) and a Dashboard 280 to 360 ms slower. Sizes between 4,938 and 9,978 rows were not
measured, and a small ledger held as a window has not been measured.

## The start

- **The app opens a ledger in parts or not at all.** `ExpensesApp` renders `LedgerExpensesApp`, and the source it is
  given is typed as one that serves the parts (`LedgerSource`). A read in the background that fails raises a toast that
  offers to read again.
- **The owner's snapshot is shown first, and the server is read behind it.** `LedgerStart` (`src/ui/ledgerStart.ts`)
  restores this owner's snapshot when there is one (another owner's does not count, and is removed), which the screens
  show at once, and then reads the ledger. Until that read lands the session holds a snapshot, so it refuses writes and
  the screens offer none: nothing can be written against rows that may be out of date. While the read is on its way the
  refresh button turns and nothing says the server could not be reached (`catchingUp`); when it lands the screens
  change to it where they are, and say "Updated" if the ledger had moved since the snapshot. When it fails, or has not
  landed after `LEDGER_ANSWER_MS`, the app stays on the snapshot and says so, as it does offline. With no snapshot the
  loading screen stays, and after the limit, or a failure, the screen that says what went wrong offers a Try again. The
  limit ends no request (`src/data/answerLimits.ts`): a read that lands later still opens the app, or brings the
  snapshot up to date. One read is out at a time, so Try again, or a refresh on the snapshot, waits again for a read
  still on its way and reads anew only after one that failed: a second read would answer later than the first.
- **A screen that is being read stays where it is when the snapshot gives way.** A screen that can change things shows
  more than one that cannot, so the list of transactions goes on listing the rows held until its first page has come,
  and for a reader down the list until the pages reach as far as those rows did (`useHeldList`), and `KeepPlace` puts
  the row under the reader back where it was for the moment the screen takes to gain its cards. What was typed stays,
  since nothing is built again. A reader more than 500 rows down is not followed: the pages are shorter than the list
  they had, and they lose their place (WebKit leaves them at another row, or at the top).
- **A month of more rows than a request returns (`MAX_ROWS_PER_REQUEST`, 5,000) is refused at the start, by name.**
  `planRowRanges` cannot read it as rows, and part of a month would give wrong totals. It is decided from the reference
  once, at the start; a month that outgrows the bound in a session that is open is reported, and the next start refuses.
  The server refuses any write that would take a month past the bound (API.md, "Bulk transaction routes"), so such a
  month comes only from data written before that refusal, a restored backup or SQL by hand.

## Reading in parts

- **The ledger is read in parts, and the parts count only together.** `loadLedger` (`src/data/ledgerLoader.ts`) reads
  the reference first and the rows and sums after it. A part with another revision was read after a write, so the
  reference is read again and only parts that still carry its revision are kept. After three attempts the load throws
  `LedgerChangedError`, so a ledger that is written to constantly never yields a mix of two states. The reference is read
  once to open: the check for a month too large to open rides on the session's own first read of it
  (`refusingOversizedMonth`), which fails that read when it finds one, so nothing is read ahead of the session and a
  cold open does not ask the server twice. The first read also leaves out the sums of the months it reads as rows, which nothing uses; every later
  read asks for every month's, so that a month held as rows can be given up whatever happened to it. The browser's HTTP
  cache does the revalidation: a request that names `If-None-Match` itself skips that cache, so the client sends none,
  and a 304 that reaches it anyway is read again past the cache. A server without the routes, or a body of another
  shape, is a `PartsUnavailableError`, and the open fails with it. Requests stay inside the route bounds
  (`planRowRanges`, `planCubeRanges`), and a ledger built from parts has no receipt list: the parts count a row's
  receipts, and a screen that shows them asks for the lists it needs through `model.ensureReceipts` (the edit sheet for
  its transaction, a claim for its rows, the storage meter for all of them). A few lists are one request each; more
  than a few are one request for every receipt the owner has ([`GET /attachments`](./API.md#get-attachments)), and all
  of them are held. A window's parts count only the receipts of the rows it holds, so the storage meter asks for every
  receipt through `model.everyReceipt` and says it is reading them until they are held (`HeldLedger.everyReceipt`,
  dropped by a read of the whole ledger, which drops the lists the counts no longer cover). Offline it says nothing. A
  read of them that fails is kept as `SessionState.receiptsFailed` until one works, and the meter says so; a refresh,
  or opening Settings again, reads them again.
- **A screen reads one of two row lists, and the wrong one is wrong only when the model holds a window.**
  `ExpenseModel.dataset.transactions` is the real rows: what is shown as a transaction and what engines that read dates,
  descriptions, labels or links are given. `sumsOf(model)` adds one row per summed cell and goes to the engines that
  only add amounts and to the spending groups. A ledger's model always has `sums`, the same rows as `dataset` while
  every month it has is held as rows; only a model built from a whole dataset (`buildExpenseModel`, in tests) has none,
  and `isWindow(model)` is how a screen asks which it is. For a window the model also carries `history`, the recurring series of the whole history, which the
  Overview and Spending hand to the engines that would otherwise classify fixed spend from the rows they are given. A
  new screen that adds amounts reads `sumsOf(model)`, and one that lists or searches rows reads `dataset`.
  [ENGINE-HISTORY.md](./ENGINE-HISTORY.md) says which engine is which. A list that shows a month the model holds only as
  sums shows nothing for it, never a cell. A model built from `dataset` alone (`buildExpenseModel`) has
  no `sums` or `history`, so it is right only for a model that holds every row. `ledgerModelSweep.test.ts` holds the
  readings the Overview, the Spending view and the monthly tables make to the same readings over every row, and
  `ledgerPinnedReadings.client.integration.test.ts` those the Flagged card, expense and past reports, reimbursement
  links and instalment plans make, from a session moved between months and written to, over the real routes. They
  read rows whatever their age, so they are right only while every row they follow is pinned.
- **The Dashboard's chart asks for nothing and draws or averages only months held whole** (`holdsMonth(model, month)`).
  While a read is pending, after it fails and offline, a month may have only its pinned rows here, and a line of those is
  a wrong figure: never infer that a month is held from rows being there (`monthOpeningHeld.test.tsx`).

## The window

- **Every ledger is a window, whatever its size.** The policy (`src/domain/ledger/hydration.ts`) names how many months
  with data are held as rows, `dataMonths`, 13 by default (`DEFAULT_HYDRATION_POLICY`). A window whose months all fit
  in it is still a window: it holds an empty list of sums (`cells`), and reads the series, counts, export and recent
  activity from the server like any other, so a short ledger runs the path a long one depends on. Nothing asks whether
  any month happens to be a sum, which would change as the screens move between months. A saved copy whose `cells`
  is not a list was written by a build that held small ledgers in full, and is discarded like any other copy this build
  cannot open: the app reads the server instead, and offline it has no copy until it has read one.
- **`?window=3` in the address holds the ledger as a window of that many months, on staging and development builds
  only.** It is kept for the tab's session and `?window=off` forgets it (`src/config/ledgerWindow.ts`); a production
  build ignores both the address and what was kept. It is for trying a shorter window on a ledger that fits in the
  default one. A window shorter than `HYDRATED_DATA_MONTHS` (13) does not give the figures of every row: the spending
  groups and their detail, movers, the pace signals and, while the month is open, the Overview's figures read rows 12
  months back ([ENGINE-HISTORY.md](./ENGINE-HISTORY.md), "Where a bound changes the output"), and the sweeps hold exactly
  that (`ledgerSweep.test.ts`, `ledgerModelSweep.test.ts`). Only a window of 13 or more is compared figure for figure,
  and the sweeps run the default policy itself for ledgers of 5, 13 and 14 months.

## The session

- **A ledger held open changes by patching writes in, and what a write moved is read again.** `LedgerSession`
  (`src/data/ledgerSession.ts`) holds the reference, the pinned rows, the rows of the months being looked at and the
  sums of the months that are not rows (and of those a write has touched). A write is patched into the rows held at once, and `reconcileHeld` names the months whose sums
  it moved (a row in a month that is not held, a row that stops being pinned) for the session to read again, because
  the browser cannot tell what a write did to months it does not hold. Reads are guarded per resource: a write to the
  rows drops a read of the rows that started before it and leaves a read of the reference alone, so an old value is
  never shown again, and a refresh that a later refresh has overtaken is dropped, failure included, whichever answers
  first. A write also makes the held revision unknown until a part is read again, so the next read of another month
  reads everything rather than mixing two states, unless the server vouched for the write: each answers with the token it
  found and the one it left ([API.md](./API.md)), and `RevisionTrail` (`src/data/ledgerRevisionTrail.ts`) carries the
  revision across patches whose receipts follow on from it, one after another. The next month is then read alone, and
  the token it comes back under must be the one the trail knows, or everything is read. A write the server answered with
  more than the patch shows, or that reached rows nobody here holds, is followed by a read of everything as before.
  The held ledger's own `revision` is left as the reads give it (null after a write), which the series and the counts
  read as "not compared". Months held beyond the window around the month shown are given up
  oldest first, except one that has no sums (the first read leaves out those of the months it reads as rows), since
  giving it up would take it out of the totals.
- **A write the server answers with more than the patch shows is followed by a read of the whole ledger, not by a hand
  mirror of its effects.** `cascadeOf` (`src/data/ledgerCascade.ts`) recognises these from what the patch did to the
  dataset: deleting a category, account, flag, label or plan, giving a flag an auto-label or a row a flag that has one,
  adding or changing a plan, and settling rows or deleting the payment that settled them. A new server-side cascade
  needs a case there and a test. `patch()` answers true for a cascade, and for a card statement marked paid or
  unpaid, as it does for a change to a row, so the list read in pages is read again (`applyWrite`): the server moved
  rows the patch cannot show. A plan's instalments are inserted by the server when the ledger is read, so for a plan the
  list is read after that read has finished (`afterPlanWrite`). A read in the background that fails (after a cascade, of a month or of a receipt list)
  is kept in `SessionState.error` until a refresh works, because what is shown may then be out of date;
  `useLedgerData` returns it as `backgroundError` for the app to tell the user. So is a read of the list that failed
  after a write or a refresh, until a read of it works, and a refresh whose read of the list failed finishes as failed
  and not as updated.
- **A write to rows the browser may not hold is followed by a read of what it moved, not by a patch.** The patch
  functions only map the rows the session holds, so an edit or delete of a row on a page of the list, or of the rows a
  filter matches, whose month is held only as a sum would change nothing here: not the month's sums, not the series, not
  the list. `useExpenseActions` passes each row write's reach (`WriteReach`: the ids it named and the fields it wrote)
  to `LedgerSession.patch`, which reads the rows and sums again, once, if any id was not held as a row (asked before the
  patch removes it), and notes the series stale only if the fields written could change one (`reshapesSeries`; rows
  removed always could). A row the write added is not one the session can be missing: the patch counts it in its month and that month's sums are read again. A write that
  answers with counts and not rows (labels added through the bulk route, an edit on a filter) names no ids and is always
  followed by the read, and so is a bulk write that fails, since part of it may have gone through.
  `ledgerWrites.client.integration.test.ts` holds the sums after each kind of write to those of a fresh read.
- **A windowed model's `history` is the server's recurring series, read when a screen that uses them mounts.** A series
  needs every row it is made of, which a window does not hold. A screen that reads `history` (the Overview, Spending,
  the Upcoming card) calls `useHistoryWatch(model)`, and `LedgerSession.watchSeries` reads
  [`GET /series`](./API.md#get-series) into `SessionState.series` when they are missing or stale. The server reads every
  row for them whenever the revision has moved, a row read per transaction, so they go stale only after a write that
  could change one (`touchesSeries`: a row that counts was added, removed or edited in what a series is made of, which a
  flag, a label or a note is not), after a write the server cascaded (a plan deleted turns its instalments into rows of a
  series), after a refresh that found another revision, or when the rows and the series were read at different
  revisions. They are read when the next screen mounts, never on a timer, and not while a screen that uses
  them is already showing, except on a refresh (the user's, or the one a write that moves more than its patch shows
  starts), which reads them once. `useLedgerData` folds the rows written since they were read into them (`foldNewerRows`), so
  logging the charge the Upcoming card offers clears it at once, and the Overview and Spending keep the split as of the
  last read until then. While the model has no `history` (the first read has not landed, it failed, or the browser is
  offline on a copy saved before any were read) it says so (`historyNote`, which `HistoryNote` shows): the figures that
  need it use the months loaded, and the Upcoming card offers nothing, because the rows of a window can show a charge
  as regular that the whole history does not. While the first read is on its way, and after it has failed, each card
  whose figures it can change says so on the card itself (`ChargesLine`, from `chargesState`): the pace, where the
  income went, what changed, the detected fixed costs, the pace and mover highlights, and Spending grouped by fixed and
  flexible, list and detail. The totals, the other groupings and the baseline never change with it and say nothing, nor
  does any card offline, where the note says what the figures use. A read that fails, or finds the ledger at
  another revision three times, is reported and not started again for a minute, and a refresh lifts that. A screen that starts reading `history` calls the hook.
  `ledgerSeries.client.integration.test.ts` holds those readings, and the card after a write, to those of every row, over
  the real routes.
- **The offline snapshot of a ledger is one record per owner, read-only, and never fails a load.**
  `saveLedgerSnapshot` (`src/data/ledgerSnapshot.ts`) keeps the current owner's held ledger under a key that names them
  and removes every other record in the store, and so does loading one, so a second person on the same browser never
  opens the first one's figures from this snapshot, not even before their own ledger has been saved. Nothing is saved for an account that another tab has since signed out (`accountHere.ts`). A record from another build (`SNAPSHOT_VERSION` moves with every required dataset
  field), another ledger format or another owner is discarded when it is found. Saving and loading never throw. It is
  saved after an open, a refresh and a change of month that read months not held (`viewAndKeep`), so a month opened
  online is there offline afterwards. A window's copy keeps the recurring series too, when they were read under the revision its rows were read under with
  no write since that could change one, and none otherwise (`copyOf` in `ledgerSessionCopy.ts`), so offline the
  fixed and flexible figures are the ones shown online. They are read when a screen first wants them, after the rows,
  so the copy is saved again once they land. Restored, they count as read under the copy's revision: a refresh that
  finds the ledger unchanged keeps them. The usage counts are not kept, since only the editors show them and the
  editors are hidden offline, and neither is the Upcoming card.
  While the session holds the snapshot it refuses writes, and a read that lands ends it, keeping the snapshot's receipt
  lists only if the ledger has not moved. A read the server answers with 401 or 403, at the start or on a refresh,
  removes the snapshot and takes what was shown off the screen; a failure of any other kind (no answer, a 5xx) leaves
  both. The store's database and store names (`offlineCache.ts`) are what every saved copy is found under, so they do
  not change. Builds that loaded the whole dataset kept one record there under `latest`; nothing opens it, the lookup
  for a saved copy does not count it, and the next save of a ledger removes it.

## Lists in pages

- **A list read in pages is held by position, and a statement payment waits for its day.** `TransactionPager`
  (`src/data/transactionPager.ts`) reads `GET /transactions/list` a page at a time for one filter and hands the
  server's cursor back as it came, with the filter the list started with. It never rebuilds a cursor from its rows or
  from the filter the screen holds now, so a filter that changed under a cursor (the month rolled over at midnight)
  starts a new list. A row edited after its page was read can arrive again on a later page, and the later copy
  replaces the earlier. Statement payments are not served: they come from the statements and the cash rows and sort
  after the transactions of their day, so `pagedListRows` leaves one out until a row of an older day, or the end of the
  list, shows that no more of its day is coming. A screen calls `refresh()` after a write: paging by position cannot
  show a row that moved to a place behind the cursor or drop one deleted from the pages already read. `refresh()` reads
  the list again down to the depth it had and swaps it in when every row is there, so the reader keeps their place, and
  settles when that read has ended: `refreshFailed` says it failed, and then the list on screen is the list before the
  write. Before that read answers, a write that is known is put into the rows held, by id (`patchRows`, from what the
  patch did to the rows): gone rows go, changed rows are replaced or leave a list their edit took them out of, and a new
  row comes in if the filter matches it and it is before the end of what was read. The read replaces all of it. While no
  screen is attached (`attach()`) a refresh is only noted, and made when one attaches. Only a change of the
  search text waits for the settle time, any other change of filter is read at once, and a read that a newer filter
  outlived is cancelled. The count and net spend come from `GET /transactions/summary`, apart from the rows, when the
  filter changes or a refresh asks, and `summaryStale` says when they may no longer fit the rows. With no row and no
  figures there is no count (`ListView.count` is null) and the header and the announcement say nothing.
- **In ledger mode the Transactions tab asks the model for its list, and the list is read in pages.** The model
  carries a `pagedList` (a `TransactionPager` and the hook that gives the tab its rows), and a model without one is
  listed from the rows it holds as always, so nothing changes with the mode off. The tab hands its filter to the
  hook and takes back the rows with the statement payments merged in, the net spend and a count that says `1000+`
  when the summary stopped counting. A footer under the list reads the next page when the end comes near the
  screen and offers to try again when one failed, and never retries by itself. While the model is read-only the rows
  it holds are listed, since there are no pages to read, and they stay listed until the first page has come.
- **Selecting every row a filter matches is selecting the filter, with the count and revision the user was shown.**
  `TransactionPager.matching()` gives them while the figures fit the list (the filter is not being typed, nothing is
  being read, and the count is not capped: an edit reaches at most 1,000 rows). The choice keeps that count and revision
  as they were, since the server answers 409 and changes nothing if either has moved. The refusal lets go of the choice
  and the figures are read again before the user chooses once more. A new filter, or picking or clearing a row, ends it.
  It offers no delete, because a delete names its ids (the browser sends more than 500 in several requests), and a
  rename cannot say what it replaces, since only the rows on screen are known. With labels and an edit together the
  labels go first, as adding them never changes which rows match, and the revision is read again between the two
  requests. A write from another tab in between that swaps one matching row for another leaves the count as it was, so
  the edit can reach a row the user was not shown; the server has no single request for both. Rows chosen one by one
  are edited through the filter too when they are exactly the rows it matches: that costs the same statements however
  many rows there are ([API.md](./API.md#bulk-transaction-routes) has the count). An edit by id is a handful of
  statements however many ids it names, but nothing larger than 100 has been run on D1, so by id a request names at most
  100 until one has. A list that does not hold every row cannot tell a chosen row it no longer shows from one deleted
  elsewhere, so it counts it as not shown.

## What a window cannot work out from its rows

- **A window's autocomplete is its own matches at once and the server's older ones once the typing settles.**
  `useLedgerData` gives a model that holds a window an index that carries a `useSuggestions` hook, which
  `DescriptionCombobox` calls in place of `search` when it is there (`withOlderDescriptions`). The rows held are the
  browser's side and the rows booked before `olderThan(held)` are the server's: the oldest month of the run of months
  held up to the newest, so a month held beyond a gap is found on both sides and taken once. After `SETTLE_MS` without
  a keystroke, when the browser is online, `GET /descriptions/suggest` is asked for the descriptions starting with the
  text among the older rows, with the browser's locale, and `mergeDescriptionMatches` joins them to the browser's own
  in the list's order (a start of the text first, then by use, then by recency), with the server's finds counted as
  unused since the server counts no rows. So it differs from a list of every row's descriptions in two ways: an older
  description is found only by its start, never from inside, and its older uses do not count, so once the rows held
  fill the list on their own an older description does not show at all. Typing is never held up:
  a read that more typing overtook is cancelled, one that fails or is refused keeps the matches shown, a prefix the
  server calls `tooBroad` keeps the rows held until more is typed, and the matches of the shorter prefix that still fit
  stay on screen while the next is read. The older matches can move what is listed: the combobox keeps the highlight
  as the suggestion's label and sends a click to the row that was pressed, so Enter and a tap accept the suggestion
  that was chosen. What was read lasts as long as the index, which is rebuilt when the rows held change. A model that
  holds every row has no hook and its `search` is the whole answer.
- **A window's usage counts are the server's, and a count that is not known is never zero.** Settings reads them through
  `useRecordUsage(model)`: a model that holds every row counts them from its rows, and one that holds a window carries
  `useUsage`, backed by `LedgerUsage` (`src/data/ledgerUsage.ts`). `GET /usage` is read when a screen that shows the
  counts mounts and they are missing, flagged or failed, again after a write that could change one (`touchesUsage`: a
  held row's category, account, flag or labels, or a record added or removed, or a write to rows not held that wrote
  those fields, none, or added or removed rows), and once when the rows are read at another revision than the counts.
  The browser's cache answers a read of an unchanged ledger for two rows. The counts show as a dash while none has been
  read and the delete of a category or account waits for them; when they could not be read it is left to the server's
  409, which sends the user to a reassignment. A flag or label has no such answer, since deleting one unflags its rows
  without a word, so its delete waits for counts that can be taken (`settledCount`: none while they are being read, may
  be out of date or could not be read) and its sheet says what is not known. `UsageView.note` says why counts cannot be
  taken as they are (being read, read before a write, or not readable) and `UsageNote` shows it.
- **A window's file of every transaction is read from the server, and the month shown is written from the rows held.**
  A model that holds a window carries `exportAll`, the number of rows and a read of them all; one that holds every
  row has none and writes its dataset. The read walks [`GET /export`](./API.md#get-export) a chunk at a time
  (`exportAllTransactions`), starts again when two chunks were read under another revision, up to three times, and
  puts the rows newest first so the file is the one the whole dataset gives. The section says how many rows it is
  reading, and a read that fails writes nothing. Offline on a window's copy there is nothing to read it from, so the
  button is switched off and says it needs a connection.
- **A window's Recent activity is the server's, since the newest rows may be in a month the window does not hold.** A
  model that holds a window carries `recent`: "Latest" is the first page of the list route with a limit of eight, and
  "Recently added" is [`GET /transactions/recent`](./API.md#get-transactionslist), the eight highest ids. The Dashboard
  lists the rows it holds until the answer comes, and when it cannot be read, and reads again when the rows held change.
  Offline the model carries no `recent`, so a start on the saved copy asks nothing of the server. Ids only grow and the
  database sets `created_at` on insert, so the highest ids are the rows saved last.
- **A window's list of stopped suggestions asks the series for the newest charge of each.** A stopped series comes back
  when a later charge is logged, and for a window that charge may be in a month it does not hold. `model.newestCharges`
  (`newestChargesOfSeries`) is handed to `stillStopped` as `known`, and the Settings section reads the series while
  something is stopped.
- **Offline, a window says which months it has rows for.** `model.savedMonths` is the set of months saved on the
  device, and only a window kept offline has it. The header month shows a filled dot on a saved month and a hollow one
  on the rest, the Transactions list says "This month's transactions aren't available offline. Reconnect to see them."
  for such a month, above the rows every month keeps (investments, instalments, flagged and settled rows) or in place
  of an empty list, and a range of dates that reaches one says some of its months are not saved; either way the count
  and net spend show a dash, since they would read as the whole month's (`offlineWindowNotes`). A line under the list
  says how many months it is showing, since the totals of every month are known and the rows of most are not. A card
  that reads rows says so in place of its figures when its month, or a month it compares with, has no saved rows
  (`src/ui/analytics/unsavedMonths.ts`): on the Overview, where the income went, the pace (the month before too) and
  what changed (the three before), whose hints are left out with them; on Spending, a grouping by fixed or flexible,
  label or description (its 12-month trend too), and a category's item counts and biggest expenses, whose amounts are
  totals and stay (all of a category's figures while its month is open, when the three months its change is against
  are cut to the same days), with the sort by items hidden; and the export of the month in Settings. A card that only
  adds totals is right for every month and says nothing. The KPI tiles read rows only while their month is open, of it
  and of the months they compare it with; rows booked ahead of the open month can leave those out of the newest
  window, and then the tiles keep the month's figures, drop the comparison and say why.
