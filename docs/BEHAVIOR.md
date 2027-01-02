# Transaction behavior

For a contributor changing how transactions are imported, how instalment plans and recurring suggestions work, and how
budget months and currency are set. Each section says what the app does and why.

## CSV import format

Transaction import expects the same header as export (see `src/domain/data/exportCsvFormat.ts`):

`id,date,budget_month,description,category,account,type,amount_cents,status,cancelled,notes`

- **category** / **account**: must match existing names exactly.
- **type**: `expense`, `income`, `investment`, or `refund`.
- **amount_cents**: integer cents, positive; an `investment` may be negative for money taken back out of the portfolio.
- **date** / **budget_month**: ISO `YYYY-MM-DD` and `YYYY-MM`, and a real day and month (`2025-02-30` and `2025-13` are
  refused).
- **description**: text of at most 140 characters, which an import, a new transaction and an edit all hold to. The
  server refuses a whole import with the row number when one row breaks a rule.
- Easiest path: Settings → Data → Export, edit the CSV, then Import.

**Quotes and line breaks.** A value with a comma, a quote or a line break in it is written in double quotes, with each
quote inside doubled, and a description or a note of several lines is one row. The import reads every row the export
writes, but for the notes named below. A quote that does not belong never takes a row into the text of another unsaid
(`src/domain/data/csvRows.ts`):

- **Inside a text**, where it neither opens nor closes it (`5" pipe`), it is part of the text.
- **One that opens a text and is never closed** gets its own line refused. The rows after it are read as ever.
- **One that closes a text early** leaves the rest of it on the same line, which is then refused for its number of
  columns, or on the next lines, which are refused together with the row they belong to.
- **Two in different rows** can look the same, to the last byte, as one note with rows pasted into it. Every line from
  the first to the second is refused by its number. A line counts as a row by any one sign of it (its id, date, month,
  type or amount), so one whose date cannot be read is named too. A real note is refused the same way when it has a row
  of an export pasted into it, or a line that looks like one.
- **One beside a row pasted into a note** cannot be told from a damaged row followed by a real one. The pasted row can
  then be imported as a transaction, or the note kept up to it.
- **More than 11 columns** are accepted only when the extra ones are empty, as a spreadsheet leaves them.

Settings → Data → Import includes a **Download template** with the header and one example row.

**An import that stops part way** has saved the requests before the one that failed. While the page is open it keeps the
rows that are left, and confirming again sends only those. After a reload, a closed browser, a change of person or
another choice of file, the Import section says how many rows were saved, or may have been, and which lines of the file to
delete so that only the rest is imported.

- **The note knows its file** by its number of rows and by marks of a few rows, numbers the rows cannot be read back
  from. It still knows the rest of it when the row that was refused was put right or taken out, or when rows that could
  not be read now can. Beside the rest it says the file can be imported, since deleting the same lines again would lose
  rows.
- **Lines to delete are named only where they are sure to be right.** Beside a file it is not certain of, it says so and
  names none. Once another file has been imported it names none either, since that one may have had the rest. A file
  that stops too gets a note of its own.
- **It goes** when that file or its rest has been imported to the end, or when the person dismisses it.
- **It is kept in the browser**, for each person, and holds counts and marks and nothing of what the rows say. It is
  written before and after every request, so it is true however the page went, and it outlives a session that was ended
  on purpose, since that is one way an import stops.
- **An import holds a browser lock while it runs.** Another tab counts along and cannot start a second one, and a note
  without the lock is of an import that stopped.

### Investment withdrawals

A negative `amount_cents` on an `investment` row is money taken back out of the portfolio: a sale to cash, a dividend
paid out. The transaction form records it as Withdraw. Every other type stays positive. The rule lives in
`src/domain/data/amountSign.ts`; the application layer applies it to a payload that carries both fields, and the D1
adapter checks a patch that carries only one of them against the stored row, and refuses a bulk type change away from
`investment` while any target row is a withdrawal.

## Statement `paid_on`

`paid_on` is always user-authored: flipping a statement to paid sets it to today's date (or whatever the user picks),
full stop. No code in this repo infers a bank's payment date.

## Currency, number format & budget months

Three per-owner `settings` columns (nullable, migration `0011`) generalise the tracker beyond a single currency and
calendar-month convention: `currency_code`, `number_locale`, and `budget_rollover_day`. `NULL` on any of them falls back
to built-in defaults (EUR, `de-DE` grouping, rollover day 1). They are set during onboarding (the first step of setup)
and editable under Settings → Money & months.

Display is driven by a resolved `MoneyFormat` (`resolveMoneyFormat(currencyCode, numberLocale)`) provided app-wide via
`MoneyFormatProvider`; components read it with `useMoneyFormat()` while pure helpers (`formatCents`, `formatMoneyInput`,
`parseMoneyToCents`) take a `MoneyFormat` argument. Money inputs are free-text with `inputMode="decimal"` so a
comma-decimal locale is not rejected by a numeric field.

`budget_rollover_day` (1–28) sets the day a new transaction starts counting toward the next budget month.
`defaultBudgetMonth(isoDate, rolloverDay)` applies it; day 1 means plain calendar months. It threads through the
transaction form defaults, the date field, statement-add seeds, and the tag on an Upcoming suggestion that files under
another month than the one on screen. The
migration's final `UPDATE` sets a day-13 rollover for the placeholder owner (see `docs/DEPLOYMENT.md`, the `0011` note).

A new transaction is offered `recommendedBudgetMonth` (in `status.ts`, next to the paid-statement check), not the date rule
alone. When the date rule lands on the open month (the one today falls in), every card that spent in it has that month's
statement paid, and the next month already holds a row, it offers the next month, whatever the rollover day. It never
goes back a month, ignores cancelled rows and cards with no spending in the month, and leaves a back-dated entry in its
own month. `defaultBudgetMonth` itself is unchanged because Upcoming, Analytics and Goals use it as "the open month".
`suggestBudgetMonth(model, date)` in `transactionFormState.ts` is the call the form, its date field and the batch form
use.

The "+" on a day header of the Transactions list uses it only under the date scopes that mix budget months (last 3
months, all dates, custom). With the list on a budget month, a row added from a day's header files under the month on
screen, settled or not: the day is listed there because its rows belong to that month, and the owner pressed + inside
it on purpose (`dayHeaderSeed`). The big + button has no month in view and keeps the rule above.

A row carries its budget month as a small tag ("Jan '27") only where the month says something (`showsBudgetMonth`):
on a row budgeted in a month other than the one the screen shows. The date does not count, so with a month that starts
on the 24th the rows dated 24 to 31 December in a January list carry no tag. The Transactions list on a budget month,
the Dashboard's Recent activity and a flag's rows in the Flagged sheet all go by the month on screen, so in the days
after the month turns only last month's rows carry one. A list with no month of its own (Transactions over the last 3
months, all dates or a custom range) tags every row.

Changing the date in the form moves the budget month with it only when nothing chose the month: the big +, a day's +
under the mixed scopes, a duplicate and a captured payment. A form opened from inside a month (a day's + on a budget
month, an installment's or an Upcoming charge's +) carries `budgetMonthFixed` and keeps its month, and so does an edit.
Once the budget month is set by hand it stays, whatever the date does. When the date does move the month, a line under
the two fields says to which, and a screen reader reads it out (`useBudgetMonthRule`). The rule lives in the form rather
than its fields, which unmount on the installment step.

Saving a row whose budget month, or whose date by the rollover rule, is more than three months from the current budget
month (the one today falls in, whichever month the screens show) asks first in the shared confirmation sheet, naming the
month and how far it is (`farQuestion`). It does not ask when the date and budget month are what the form opened with,
since the owner put them there (an edit left alone, a day's + in a month they went to, a captured payment on its bank's
date), except for a duplicate, whose old date is the mistake the question is for. A form opened in a far month by an
edit or a day's + is someone filling in that month, so a new day there saves at once; moving the row to another
budget month asks, and so does a date more than three months from that month (a slip of the year). A retry after a partial save does
not ask again. Rows saved without this form (an import, the Add multiple form, a one-tap add on the To review card) never ask.

The cash reconciliation table derives a never-stored `reconciled` flag per month (`actualCashCents !== null &&
unpaidLiabilityCents === 0`) and shows a ✓ badge; it does not block editing.

## Installment plans

An installment plan models one bounded purchase split into a fixed number of equal monthly payments (e.g. a phone
financed over 24 months), distinct from recurring detection which infers patterns. A plan lives in `installment_plans`
(owner-scoped, migration `0009`); each recorded payment is a normal transaction carrying `plan_id` +
`installment_index`. The index is assigned server-side from recorded progress on write (insert, or link/move on update);
the duplicate check excludes the row being saved so a linked row can be re-saved at its own index. A partial unique
index (`owner, plan_id, installment_index`) blocks duplicates. Plan-linked transactions are excluded from recurring
suggestions.

Schedule anchoring: `anchor_budget_month` is the budget month of `start_installment_index`; every other installment's
budget month is that anchor shifted by the index offset. `start_installment_index` is 1 for a fresh plan, higher when
importing a plan already in flight.

Due day: `due_day_of_month` (nullable, migration `0010`) is the day of the month a payment posts to the card. A new plan
captures it automatically from the day of the logging transaction; you can set or correct it on the plan edit form
(leave blank to clear). It is the charge day, not the day the card's bill is paid: a card that debits on the 1st can
carry a plan whose charge day is the 6th. It clamps to the month length (day 31 in a 30-day month becomes the 30th).
Plans with `NULL` are treated as "unknown day": a suggested or auto-created payment is dated the 1st of its budget month
and the card reads "Due this month".

Payment dates: a payment's calendar date is its budget month shifted back by the gap the plan's earliest recorded
installment shows between its own date and its budget month (`calendarOffsetMonths`, ignored past one month as a likely
typo). An owner who counts a charge in the month its card bill is paid therefore gets a first installment dated in
August and counted in September, then one dated in September and counted in October, without configuring anything. With
nothing recorded yet, or no gap in the first row, the date falls in the budget month. The same date is used for the Due
text, the `+` seed, and the rows created automatically for credit-card plans.

The Transactions tab is the single home for installments. Creating, attaching, moving, or unlinking a plan happens
inside the transaction modal (add or edit): the "Installment plan" button swaps the modal body to an installment step
where you pick None / New plan / Existing plan (plus Change plan / Remove on an already-linked row). A new plan is
derived from the transaction's own fields, anchored to its budget month. A new plan is saved together with its payment,
new or already saved, in one request; link, move and unlink go through the standard create/update endpoints.

Managing plans (progress, edit details, complete/reactivate, delete) lives behind the "Manage plans" button on the
Installments card, which the Plans button above the transaction list opens as a sheet; "Manage plans" closes that sheet
and opens a modal listing every plan with a step-swap edit form. The card
shows each active plan's payment for the viewed budget month as one row with one status pill, and the pill carries the
date so a row never says its state twice: "Due 12 Jun" (nothing logged yet, with a `+` that opens the add-transaction
modal pre-seeded from the plan), "Forecast for Jun" (logged on a card whose statement is unpaid) or "Paid 4 Jun". The
pill follows the transaction's derived status, not the account type. Each row also shows the position ("2/24"), a Debit
or Credit chip (from the account's settlement type) and the plan's last payment month. A paid debit installment shows
its own date, since logging it is the payment; a paid card installment shows the statement's `paid_on`, because the
charge date is when it hit the card, not when it was paid. There is no card due date in the app, so a Forecast row names
its budget month rather than a day. The card is a size container and the layout follows its own width, not the viewport:
a table with column headers on a wide card, two lines on a phone, three lines below 375px so the name still fits, and
plain wrapping when a large text size leaves no room even for that (the thresholds are in rem, so they grow with the
text). The styles live in `InstallmentsCard.module.css`, separate from the recurring Upcoming card's. The Plans button
is there whenever any plan exists, so "Manage plans" is always reachable. Only the recurring Upcoming card is windowed, see
below.

Automatic creation for credit-card plans: `backfillInstallments` (`functions/_shared/dbInstallmentBackfill.ts`) runs
when the dataset, the reference or the usage route is read and the browser's copy is not current (a 304 skips it), and
when the backup loads a dataset. For each active plan on a deferred-settlement account it inserts every installment that
has come due and isn't recorded, oldest first, up to the owner's current budget month (rollover-aware, on the server's
UTC clock). A credit-card installment's charge is a certainty from the day the plan is created, so there is nothing to
confirm by hand; a debit-card installment is the only signal the app gets that money left the account, so debit plans
stay manual by design. Rows are inserted with `ON CONFLICT DO NOTHING` against the unique index, so concurrent loads
never create a duplicate; one plan failing doesn't stop the others, and a failure never fails the load itself. When the
final installment exists the plan is marked complete (`maybeCompletePlan`, which also runs after any transaction write
that reaches the last installment; migration `0022` closed out plans that had already finished). Taking the only
payment off a credit-card plan, or deleting it, deletes the plan in the same write (`deleteEmptiedPlanStatements`),
since the next load would create the payment again, and a cancelled payment does not count; a debit plan stays. The
question before a delete says so when the plan goes too, and so does the note under Remove, New plan and Change plan
(`plansEmptiedBy`).

One of several payments deleted from a credit-card plan stays deleted: the plan keeps its number in the same write
(`created_through`, `keepTakenOffStatement`; the page's copy is `withPaymentsOff`) and only later ones are created. Until
one is, its month shows it as due with a `+`. A payment put on the plan by hand for a later month gets that month's number
(`nextIndexIn`). Taking the newest off still gets it re-created. To stop the schedule, complete or delete the plan.

Linking pre-existing rows: open the row, use the installment step, and attach it to the plan (index defaults to the
plan's next open slot, overridable).

## Recurring suggestions (Upcoming)

`detectUpcoming` lists the monthly charges that are due today and not yet logged. It reads the dates of a series' own
charges and never the budget month on screen, so the same charges are due whichever month the Transactions tab shows.
The tab (`useUpcoming`) offers them in the month today falls in and in the newest month with data, which differ for a
few days around the rollover, and not in an older month that is being looked back at. They are the first group of the
list (`UpcomingGroup`). A search shows the charges it matches (by description, or by the amount the text reads as),
as it does the payments; other filters leave them out with a line saying how many are due. The group stands before the list rather than
in its rows, so paging, windowing, selecting and the count and net spend never see a charge that is not a payment yet.
A row's Add opens the add form; Dismiss and Stop suggesting are behind a swipe on a touch screen and in the sheet a tap
on the row opens.

**Which series.** Transactions are grouped by description, account, category and type (`groupTransactions`, which the
Analytics fixed-cost split shares). A group is a series when it has at least three occurrences, a median gap of 25 to 37
days and at least 60% of its gaps near that median. Installment-plan payments and cancelled rows are left out. Weekly,
quarterly and yearly patterns are recognised (`classifyFrequency`) but not suggested: none reaches the list.

**The next charge.** The usual date comes from the newest three charges (`PREDICT_HISTORY`): the day of month, plus a
few days either side of it for a charge that moves between the end of one month and the start of the next, so a billing
day that has moved is followed after two charges and one odd row cannot pull it. The series is waiting for the first
usual date that no logged charge covers. A charge covers a date when it was logged from the start of the date's window
on, or up to 14 days before the date (`LOGGED_EARLY_WITHIN_DAYS`), whichever budget month it was booked to. So a bill
logged on the 3rd for the 10th, or a charge's own Add saved with an earlier date typed in, does not bring the charge back,
whichever budget month the row went to. Half a month back or more, a row is nearer the
previous usual date, or an adjustment, and does not hide the next reminder. Its Add files the suggestion under the budget
month the add form offers for that date (the rollover day, moving on a month once the open one is settled), not under
the series' own booking habit, which can be a month that has since closed. A series the owner books against its date
opens on the month the date gives, and the owner changes it by hand.

**When it shows.** From `leadDays` before the usual date: one day, plus how early the newest five charges landed before
the usual day (`WINDOW_HISTORY`), capped at four more. Earliness is measured around the nearest occurrence of the day,
so a charge billed on the 31st or the 1st counts as a day apart. The group keeps it until the charge is logged, it is
dismissed, or it is 7 days past its date (`OVERDUE_EXPIRY_DAYS`). Most charges are logged within a day or two, so one
still missing after a week is more likely a series that stopped than an entry that was forgotten, and a longer wait
mostly shows cancelled subscriptions. A charge logged 8 to 10 days late has had a reminder for the week before it, but none
when it is logged.

**Missed charges.** The group waits for two charges (`EXPECTED_CHARGES`): the next one and, if that one never gets
logged, the one after it. Forgetting an entry therefore does not silence the following month's reminder, and a series
with two charges missing in a row has stopped and leaves the group. The price is that a subscription you cancel is
offered for its next two charges before it goes, each for the window before its date plus up to a week after it (usually
9 to 13 days). Logging the missing charges at any time brings the series back.

**Rows and a long group.** Each row says how its date falls against today ("Due today", "Due tomorrow", "Due in 3 days",
"Due yesterday", "Due 2 days ago"), then its category and its date, a late one in the warning colour and today's in bold
(`dueLabel`); the parts wrap whole on a narrow screen, never cut mid-word. Up to four rows are shown in full. From five the group keeps the first three in view and folds the rest
behind a "Show N more" button (N is at least 2, since one row is never worth a toggle), by the same fold the day groups
in the list use, so the list below is not pushed off a phone screen. **Tag and Add.** A suggestion whose Add files
it under another budget month than the one on screen carries a tag ("For Oct"), and Add adds it to that month on its own
date. Editing the date in the form that opens leaves that month alone. Dismiss hides this
charge of the series and offers an Undo. Dismissals are kept in the browser's local storage, per device, under the
description, account, category, type and the budget month the series' booking habit gives (a key saved without the
category and type still applies).

**Stopping a series.** Stop suggesting, beside Dismiss, stops a whole series, where Dismiss only hides one month's
charge. It is kept on the device (`useStoppedSuggestions`, in local storage) as the series' identity (`seriesKey`:
description, account, category and type) and the date of its newest charge at the time. `detectUpcoming` leaves the
series out until a charge dated after that is logged, so a subscription you start again comes back by itself, and an
older charge logged late does not bring it back. A series that starts again but is never logged stays stopped. The toast
after stopping has an Undo, and "Suggestions you stopped" under Settings, Preferences lists what is stopped on this
device with a "Suggest again" button, and leaves out a series that has come back because a newer charge was logged
(`stillStopped`). Stopping a series changes nothing in Analytics, where it still counts as a fixed cost. A series whose
description changes is a new series. Like dismissals, the list is per device.

**Bank pushes and rows under another name.** The group reads the payments waiting in To review
([CAPTURE-REVIEW.md](CAPTURE-REVIEW.md#a-payment-that-looks-like-a-monthly-charge)) and marks a charge a waiting push
stands for: "Captured from your bank", with Review in place of Add. It is the same hint the To review card shows, from the same match, so a
push two series fit marks neither and a stopped series is never marked. Its Review opens that push in the add form, filled
from the series, rather than a new row, so the payment has one way in and saving it settles the push. A charge that may
already be logged under another name (a push saved with the bank's text, say) says "Maybe already added on 23 Nov as
X" and stays in the group: the row moves money the same way, its amount equals the charge's to the cent, it is within
five days of the usual date, and it is not another monthly series' own charge (`lookalikesOf` in
[`seriesLookalike.ts`](../src/domain/capture/seriesLookalike.ts)). Nothing is hidden on a guess; the person decides. The group
waits for the first read of the pushes, and for the code that reads them, before it shows, so a mark does not appear
late under a finger already on Add. It waits at most three seconds (`MARKS_WAIT_MS`): a read slower than that shows the
group without marks, and the line comes when the read lands, as it does for pushes read when the app comes back to the
front.

**What it does not cover.** The first three charges of a series, since nothing is detected before that. A series whose
description changes, or that shares its text with another (two bills under one name). Charges with no regular rhythm. A
billing day that has moved: until two charges land on the new day the group still expects the old one, so the first
charge on the new day gets no reminder in time. A cadence that is not calendar-monthly, such as every 28 days, which is
predicted by day of month and so shows on the wrong days or not at all. Someone who logs charges in a batch more than a
week late gets no reminder for them.

## Renaming many descriptions at once

Analytics groups recurring spend by description, so "NETFLIX.COM", "Netflix 0912" and "Netflix" count as three patterns
until they share one name. To merge them:

1. In Transactions, search for the old description. Filters lock once select mode is on, so search first.
2. Widen the date scope (all dates) so every row turns up.
3. Choose **Select**, then **Select all**, then **Edit**.
4. Tick **Description**, type the new name (or pick an existing one) and apply.

The sheet lists the distinct descriptions it is about to replace, because the search matches notes as well as
descriptions and can catch rows you did not mean. Renaming a row linked to an instalment plan keeps the link but it no
longer matches the plan's own description. A reimbursement payment row's description is the report's name in Past
reports, so renaming it renames the report.
