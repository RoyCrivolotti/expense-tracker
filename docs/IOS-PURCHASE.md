# The purchase in the iPhone app

For a contributor: what the app does with StoreKit. Who may write, and the routes a purchase is claimed with, are in
[SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md); the app itself is in [IOS-APP.md](./IOS-APP.md).

`Purchases` in `ios/Keel/Store/` is the one place that talks to StoreKit. Nothing in the web app reaches it yet: the ops
on the `keel` channel come later and call it. It decides nothing about access. Keel's server does, by asking Apple about
a transaction, so all the app hands out is transaction ids.

| Call | What it does | Answers |
| --- | --- | --- |
| `freeMonth()` | Asks Apple about the plans each time, and keeps nothing | `available`, `used` or `unknown` |
| `open(tag:over:)` | Shows the purchase screen; every purchase on it carries `tag`, a UUID | `purchased(id)`, `restored(ids)`, `awaitingApproval` or `cancelled` |
| `restore()` | `AppStore.sync()`, which can show Apple's sign-in, so only for a person's tap | The ids of the subscriptions now running |
| `unfinished()` | Lists what Apple has handed over and nobody has acknowledged | Ids |
| `acknowledge(_:)` | Finishes that transaction | An error if it is not held |
| `manage(in:)` | Apple's own sheet for changing or cancelling | |

- **The screen is Apple's** `SubscriptionStoreView`: the plans, their prices in the buyer's currency, the free month and
  the price after it, and the button. Above it are Keel's mark and Keel's own words (`PurchaseText`). They mention the
  free month only when Apple says this account can have it **and** every plan on the screen gives one. Eligibility alone
  is not enough: Apple documents that it can be true for a plan with no offer.
- **Restore Purchases is the app's button**, not Apple's, which tells the app nothing about what it found.
- **A purchase is not lost.** A transaction stays unfinished, on Apple's record, until it is acknowledged, so one bought
  just before the app was killed is still listed at the next start. The app listens for transactions from launch, which
  is how an approved Ask to Buy or a purchase finished in Settings arrives. If the screen is still open then, it closes
  with that purchase, but only for a transaction with this visit's tag that is neither refunded nor expired.
- **One screen at a time.** A second `open` while one loads or shows is `busy`, and so is one while any other sheet is up.
- **One action at a time on it.** While Apple has a purchase or a restore in hand the screen cannot be closed and
  Restore is off, and during a restore so are Apple's plans and their button. Should the two taps all but meet, nothing
  ends the visit or asks anything until both are over, and then the purchase just paid for is the answer. A transaction
  that arrives from outside meanwhile waits too. `open` names one purchase at most, so its caller asks `unfinished`
  after every answer.
- **Nothing is asked on a screen that is leaving**, and an alert already on its way in settles before the screen goes.
  UIKit stops the app when an alert and the screen under it move at once, which a purchase arriving from outside can do.
- A tag that is not a UUID is refused before StoreKit is asked. If the plans do not load, nothing opens: `unavailable`.
- Terms of Service and Privacy Policy open `/terms` and `/privacy` on Keel's own address. Before this ships, neither page
  may have a mark left, and Cloudflare Access must not cover that address ([PUBLIC-PAGES.md](./PUBLIC-PAGES.md)).
