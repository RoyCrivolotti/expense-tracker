# A correction un-teaches capture

For contributors: what happens to what capture learned from a saved payment when its ledger row is edited or deleted
afterwards. What a decision teaches in the first place is in [CAPTURE.md](CAPTURE.md), "What it learns".

## The rule

Every edit and delete of a ledger row, one at a time or in bulk (by ids or by filter), moves the merchant votes of
the payment that made the row, or was linked to it, so that memory ends as if the payment had been saved the way the
row reads now ([`corrections.ts`](../src/domain/capture/corrections.ts)):

| The row's change | What happens to `capture_merchants` |
| --- | --- |
| Description | Both votes, at any price and at the price, move from the old name to the new one |
| Amount | The price's vote moves to the new price |
| Category, type or account only | The votes stay; the name takes them when no later payment voted for it |
| Deleted | Both votes are taken back; a row left with none is removed |
| Anything else (date, notes, flag, labels) | Nothing |

A moved vote counts as cast when the payment was decided, not when it was corrected. So correcting an old payment's
category does not give the name that category if a later payment was saved under it, and a corrected row does not look
recently seen for the 2,000-row cap. One vote never settles a name, so a corrected name fills the form and waits for a
look.

A rename that was only a one-off ("Birthday cake" for a supermarket payment) is learned too. Where the shop's usual
name is settled, it comes back only for a payment at the exact same cents, under review, beside the usual name.

## What it reads

The payment behind a row is the recommendation whose `txn_id` is the row's id, and only one whose decision voted: an
add or a link whose learning recorded its outcome on the push (`added-as-is`, `edited:…` or `linked`). The vote is
found under the bank's text that decision used, `recommendations.merchant_raw`, which a decision keeps when it is a
shop's or person's name ([CAPTURE.md](CAPTURE.md), "What is stored"). Nothing else is needed, and nothing more of a
message is kept for this.

Left alone, and why:

- **A row typed by hand and never linked**, a dismissed payment, a card's bill: none voted.
- **A payment whose learning failed**: it cast no vote, so there is none to take back.
- **A payment whose whole message was taken for the shop's name** (a bank that puts the amount only in the title): the
  message is deleted at the decision, so the vote it cast cannot be found again. It stays until the 2,000-row cap
  removes it.
- **What the wording learned** (its amount position, type and account, `capture_templates`): whether a payment taught
  them depends on the card digits and numbers, which are deleted at the decision. The last payment of a wording sets
  them, so the next one corrects them.
- **Edits made before this existed**: the vote still sits under what the row said at the decision. A later edit takes
  back from what the row said just before it, and never below zero.

## How it runs

`withUnteaching` ([`d1CaptureCorrections.ts`](../functions/_shared/adapters/d1CaptureCorrections.ts)) wraps the five
writes in `dbTransactionWrite.ts`, `dbTransactionBulkWrite.ts` and `dbBulkEdit.ts`. Before the write it reads the
saved payments behind the rows, one index lookup per id. After the write succeeded it reads them again and moves the
votes of each row that holds what this write left in it; a row another request changed in between is left to that
request. Votes are taken in one statement and given in another, both over a JSON list, so however many rows an edit
touches it costs two reads and one batch of at most four statements.

It is best effort, as learning from a decision is: a failure is logged as `capture: un-teaching failed` with the
error's class only, the edit stands, and memory keeps the old vote. Nothing retries it.

## Known limits

- A vote taken back does not move its row's last sighting earlier, and the row's category stays as the payment that
  left it set it. The latest spelling of a name and a tie between two names are decided by that time, so after a
  removal they can differ from what saving the rows afresh would give. The counts and the winner of a clear lead do
  not (`corrections.oracle.integration.test.ts`).
- Two edits of the same row from two tabs at the same moment can each move from what the row said before both: rare,
  and one vote off at worst.
- There is no undo of a ledger edit or delete; one that is added must give the votes back the same way.
