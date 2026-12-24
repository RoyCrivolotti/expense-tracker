# Subscriptions: what the page says

For contributors. What the page shows of a person's subscription, from the status answer, and what a change made without
one does. Who is entitled, and why, is in [SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md).

The page reads `entitlement` and `freeMonth` from the status answer and decides nothing from them: `entitled` alone
says whether it may write. The rest chooses the words, in `src/ui/subscription/` (the state in `standing.ts`, every word
in `subscriptionWords.ts`), and only on a session host. At the old address nothing of it is drawn or loaded.

- **The Dashboard tells the whole story in a card, every other tab in one line.** A saved copy, no network or a sign-in
  that has ended say so themselves, and the card and the line wait.
- **While writing works, only the Dashboard speaks,** and only with a warning: the free month's last 7 days, and Apple's
  grace. Paying, free access, a cancelled subscription with time left and the rest of the free month say nothing.
- **Read-only, the card says why** by the state: the free month over, a subscription ended or refunded, a payment that
  failed past its grace, no month and no subscription ever (`lapsed` with no `until`), or that Keel can't check, which
  is a missing `entitlement` or a state the page does not know.
- **A removal day is named only while the daily removal is on** (`removalOn`, the site's copy of `REMOVE_UNENTITLED`). Then
  the card names the day under its reason, from 30 days before `removeAfter` it offers the export, and from that day it
  says the data can go any day. It never names one to an empty ledger, which has nothing to lose, or to the review
  account, which the daily removal never touches.
- **A refused write the status cannot explain** (it failed, or still says the person may write) shows that Keel can't
  check, with Try again, once the status has had a moment to answer.
- **In a browser nothing is sold.** What would open the plans says to subscribe in the iPhone app, with the sign-in to use
  there, and "I've subscribed" asks the status again.
- Days are the person's own calendar days, and every date carries its year.
