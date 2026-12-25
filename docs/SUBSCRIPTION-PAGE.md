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
- **Read-only, everything is still there to press** (`src/ui/gateWrites.ts`): what would change the ledger brings up the
  plans, or in a browser where to buy them, and goes ahead once the status says the person may write. A payment opens as
  ever; its Save is what asks. A change she did not subscribe for is refused as the server refuses it, with "Not saved"
  over what is open, which stays with what was typed; so is a 402 from a write she pressed for, while one the app made by
  itself is refused in silence. Once the status says she may write, the rest of a save that makes several requests (an
  edit and its labels, an import in parts) goes through without asking again, however long the purchase took. Nothing
  asks without a press of the person's (`navigator.userActivation`), and Goals, the tips, the setup and capture's review
  stay read-only as offline, since they write without one: "Run setup again" is not offered.
- **Only someone with no subscription is sent to buy one.** While Keel can't check, the press brings up a sheet that says
  so, with Not now and Try again, which goes ahead once the status says she may write; after a failed payment, the line
  says so, with Manage.
- **Settings, Account has a part of its own** (`SubscriptionSetting.tsx`): what the person has, what it means, one way on,
  and Keel's egg: full while paid for (a cancelled period too, since when it began is not stored), emptying over the free
  month, a dashed outline without one, and none where Keel cannot say. Monthly or yearly is the status's `plan`, and no
  plan is named while it is null.
- **Apple is asked again** through `POST /api/store/apple/refresh` after Apple's own page or sheet for the subscription,
  where the person may have cancelled, and once each time the status says `renewing`; then the status is asked again.
- Days are the person's own calendar days, and every date carries its year.
