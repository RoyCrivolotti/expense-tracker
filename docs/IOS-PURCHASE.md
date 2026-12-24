# The purchase in the iPhone app

For a contributor working on either side of the purchase: what the app does with StoreKit, what the page and the app say
to each other, and who is believed. Who may write, and the routes a purchase is claimed with, are in
[SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md); the app and its channel are in [IOS-APP.md](./IOS-APP.md).

The page's half: `src/native/storeOps.ts` speaks to the app, `src/native/purchase.ts` takes what it says to the server, and
`src/ui/subscription/usePurchase.ts` is where the subscription's card asks for it, from Subscribe and See the plans.

## Who is believed

**Only the server.** The app decides nothing about access and checks nothing about a purchase, not even Apple's signature
on it: a phone whose check fails must not lose what was paid for. It hands out transaction ids. The server asks Apple
about each one, with its own key, and answers who it belongs to and whether the person may write. So `purchased` means
that Apple handed over an id, and no more. An app that makes one up, or names someone else's, changes nothing.

**A purchase does not follow the phone.** Each one carries the tag the server gave the person who was signed in when the
screen opened, and the server goes by that tag. If Ana buys and Ben then signs in on the same iPhone, a claim of Ana's
purchase from Ben's sign-in is refused, whichever op the id came from, and it stays Ana's. What happens once hers has
ended is in [SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md#subscribing-again-from-another-sign-in).

**The app does not believe the page either.** It takes two things from it: a tag, which must be a UUID and is worth
nothing without Apple's record of the purchase that carries it, and an id to acknowledge, which must be one the app
holds. A price, a plan or a word about access from the page is not read.

## The page and the app

Every op goes through the one `keel` channel, so only Keel's own page in the main frame is answered
([the rule](./IOS-APP.md#what-the-app-does-itself)).

| op | The app does | Answers, beside `ok: true` |
| --- | --- | --- |
| `openStore` with `{ token }` | Shows the purchase screen and waits for it to go. `token` is the tag, asked of the server at that moment | `{ outcome: 'purchased', transactions }` |
| | | `{ outcome: 'restored', transactions }`: Restore, tapped on the screen, found these |
| | | `{ outcome: 'alreadySubscribed', transactions }`: this Apple account has a subscription running, so nothing opened |
| | | `{ outcome: 'awaitingApproval' }`: Ask to Buy, or a bank. No second answer comes |
| | | `{ outcome: 'cancelled' }` |
| | | `{ outcome: 'failed', why }`: the person has been told why nothing was bought. Either a purchase failed, the screen said so, and they have closed it, or the plans never opened and the app said why in an alert of its own, which they have closed. `why` is one of the first four errors below |
| `restore` | Asks Apple again what this Apple account owns; Apple may ask for its password | `{ outcome: 'restored', transactions }`, `{ outcome: 'nothingToRestore' }` or `{ outcome: 'cancelled' }` |
| `manage` | Apple's own sheet for changing the plan or cancelling | nothing more, when it has closed |
| `unfinished` | Lists what Apple has handed over and nobody has acknowledged | `{ transactions }` |
| `ack` with `{ transactionId }` | Finishes that transaction | nothing more |

`transactions` is a list of `{ transactionId }`. What could not be done is `{ ok: false, error }`. The first four come
this way only from `restore` and `manage`; from `openStore` the app has said them itself.

| `error` | Why |
| --- | --- |
| `offline` | Apple could not be reached, or did not say what the plans are within 20 seconds |
| `not-allowed` | This iPhone may not buy: Screen Time, or whoever manages it |
| `not-sold-here` | Apple sells none of the plans in this Apple account's country. Plans Apple does not know at all look the same |
| `failed` | Anything else Apple answered |
| `busy` | Something is on screen already, or still under way, a sign-in included |
| `no-click` | No click of a person's was behind it |
| `bad-tag` | The tag is not a UUID |
| `not-held` | No unfinished transaction has that id |

**What the page has to hold to**, and `purchase.ts` does:

- Claim what an answer names at once, before anything else. The app's own list may not hold it for long.
- After every answer, a cancel included, ask `unfinished` and claim each id. An answer names one purchase at most.
- Ask `unfinished` at every start, and again when the app comes back to the front: that is how an approved Ask to Buy
  arrives. **An empty list never means that a purchase is settled, or that there was none.**
- Acknowledge on the server's final answer alone, refusals included (200, 409 `bound_elsewhere`, 422), or the app offers
  it at every start for good. After anything else it stays, and is claimed again. A person whose purchase was refused to
  someone else and so acknowledged gets it on their next Subscribe or Restore, since Apple still lists it as running.
- Let nothing on screen wait for `unfinished`. After a reload it answers only once a purchase that the page before left
  under way has ended.

**Other versions.** `hello` answers version 1 for as long as pages speak it. An op that an app is too old for is
`unknown-op`, and a `hello` that is late or of another version means that nothing is asked. `storeOps.ts` makes both
`update-app`, an outcome like any other, so the page has something to say and waits for nothing. An outcome or an error
that the page does not know is read as a failure.

## What the person is told

Whoever knows why something went wrong says it. When the plans never open, only the app knows why, so it says so in an
alert and answers `failed` once the person has tapped OK. Nothing else opens while it is up, and a page that goes takes it
with it. The words are in `PurchaseText`:

| `why` | Title | Text |
| --- | --- | --- |
| `offline` | Can’t reach the App Store | Check your connection and try again. |
| `not-allowed` | Purchases are off on this iPhone | Screen Time, or whoever manages this iPhone, doesn’t allow purchases. Once they’re allowed, try again. |
| `not-sold-here` | Keel isn’t sold in your country | Keel’s plans aren’t on sale in the country of your Apple account. |
| `failed` | The plans didn’t open | Try again in a moment. |

`busy` and a cancel say nothing: what is already on screen, or the person's own tap, is the answer.

The page says the rest, from `src/native/storeWords.ts`: what only it knows, and the words above again for an op the
app does not explain (`restore`, `manage`, or an app from before it did). Keel's own server out of reach as the purchase
begins is `keel-unreachable`, "Can’t reach Keel. Check your connection and try again." Apple out of reach, purchases off
and not sold read the same after any button; the rest names the button that was pressed:

| | Subscribe | Restore | Manage |
| --- | --- | --- | --- |
| `update-app` | Update Keel. This version of the app can’t subscribe. Update it in the App Store, then try again. | … can’t restore purchases … | … can’t open your subscription settings … |
| `failed`, `no-click` | The plans didn’t open. Try again in a moment. | Your purchases couldn’t be restored. Try again in a moment. If it keeps failing, check your connection. | Your subscription settings didn’t open. Try again in a moment, or open the iPhone’s Settings, tap your name, then Subscriptions. |

A failed Restore reads as the plans screen's own, and a failed Manage gives a way that needs nothing of Keel's, so that
someone who wants to cancel always can. Nothing at Keel's address in a browser loads any of it.

What a purchase came to is said from the server's claims (`purchaseOutcome.ts`), never from the app's word alone, in
place of the subscription's card on whichever tab it was made, and announced once to a screen reader:

| The server said | The page says |
| --- | --- |
| Nothing yet, and the app has handed over a purchase | Confirming your purchase… |
| One is the person's, and they may write | Thank you, with the egg filling; Your subscription is back when Apple found one bought before |
| One is the person's, and they still may not write | This subscription isn't running (ended, or refunded) |
| One is another Keel account's (409) | This subscription is used by another Keel account, over the page, with OK |
| It could not be asked (anything but a final answer) | Apple has your purchase, with Try now. It is claimed again after 1, 2, 4, 8, 16 and 32 minutes and at each return to the front, then the card says Keel stopped trying, and Try now is one fresh try |
| Nothing, and the app is waiting for approval | Waiting for approval. Closed, the usual card comes back with a quiet line that a purchase still waits |
| Nothing, and the app has not said why | the words above |

Each card but Confirming closes with ×. Nothing ends Apple has your purchase but a final answer or ×: an empty list from
the app, or one that comes too late, says nothing of the purchase.

What the app holds and nobody has answered for is claimed at every start of the page in the app and at each return to the
front, which is how an approved Ask to Buy arrives. What such a claim finds is said only when the page was waiting for a
purchase, or the person could not write before it: a renewal, or a refund the app still holds, is no news to someone who
could write already, and the page only asks the server again. One claim or purchase runs at a time, and an answer that
comes after something newer (a press, a close) is not shown.

## What the app holds to

- **One thing at a time.** While a sign-in or any of these runs, whatever else would open something is `busy`, also in the
  moments when nothing of the app's is on screen: iOS's question before the sign-in sheet, or Apple's plans loading.
- **Nothing opens by itself.** Each op that opens something needs a click of a person's on the page in the 15 seconds
  before, and uses it up. The app hears of clicks from a script in a world of its own, which the page cannot reach, and
  counts only those WebKit trusts, which no script can make. It keeps a page's script from putting Apple's sheets up again
  and again. It is no proof of what the click was for, and buying takes Apple's own confirmation in any case.
- **An Apple account that is subscribed is sold nothing.** Apple sells an account one subscription at a time. On the
  purchase screen it could only change the plan of the one it has, with the tag of whoever is signed in now, though that
  subscription may be another Keel user's. The page claims the ids instead, and the server says whose it is. `manage` is
  where a plan is changed.
- **A page that goes takes the screen with it,** because it loaded again or iOS stopped its process. If Apple has a
  purchase in hand, that is left to end first, and the new page's `unfinished` waits for it.
- **While any of it is up the page can go nowhere else:** a request to leave Keel is dropped.

## `Purchases`

The one place that talks to StoreKit. The ops reach it through `StoreOps`, behind `StoreSeam`, so that a test can stand in
for it.

- **The screen is Apple's** `SubscriptionStoreView`: the plans, their prices in the buyer's currency, and the button.
  Above it are Keel's mark and Keel's own words (`PurchaseText`), which say what Keel is and how it renews. Neither
  mentions a free month: Keel gives that itself, before anyone subscribes, and the plans have no offer of Apple's, in
  `ios/Keel.storekit` as in App Store Connect. With one, Apple's button would say "Accept Offer".
- **Restore Purchases is the app's button**, not Apple's, which tells the app nothing about what it found.
- **A purchase is not lost.** A transaction stays unfinished, on Apple's record, until it is acknowledged, so one bought
  just before the app was killed is still listed at the next start. The app listens for transactions from launch, which
  is how an approved Ask to Buy or a purchase finished in Settings arrives. If the screen is still open then, it closes
  with that purchase, but only for a transaction with this visit's tag that is neither refunded nor expired. What this
  run of the app was handed it also keeps itself until it is acknowledged, since a store's list can drop one before that.
- **One screen at a time.** A second `open` while one loads or shows is `busy`, and so is one while any other sheet is up.
- **One action at a time on it.** While Apple has a purchase or a restore in hand the screen cannot be closed and
  Restore is off, and during a restore so are Apple's plans and their button. Should the two taps all but meet, nothing
  ends the visit or asks anything until both are over, and then the purchase just paid for is the answer. A transaction
  that arrives from outside meanwhile waits too. `open` names one purchase at most, so its caller asks `unfinished`
  after every answer.
- **Nothing is asked on a screen that is leaving**, and an alert already on its way in settles before the screen goes.
  UIKit stops the app when an alert and the screen under it move at once, which a purchase arriving from outside can do.
- A tag that is not a UUID is refused before StoreKit is asked. If the plans do not load, nothing opens, and the
  error says why.
- Terms of Service and Privacy Policy open `/terms` and `/privacy` on Keel's own address. Before this ships, neither page
  may have a mark left, and Cloudflare Access must not cover that address ([PUBLIC-PAGES.md](./PUBLIC-PAGES.md)).

## What a signed build needs

Beside [what signing in needs](./SIGN-IN-IPHONE.md#what-a-signed-build-needs), and before anyone can buy:

1. The plans in App Store Connect, with no introductory offer: Keel gives the free month itself.
2. Their product ids in `KEEL_PRODUCT_IDS`, in `ios/Local.xcconfig`, in the order the screen shows them, and the same ids
   in the server's `APPLE_PRODUCT_IDS`. A plan the app sells and the server does not know is paid for and then refused
   (422). The server's other `APPLE_` settings, without which its store routes are a 404, and `APPLE_PRODUCT_PLANS`
   (`id=monthly,id=yearly`, for the same ids), without which Settings names no plan.
3. `/terms` and `/privacy` on the host, opening without signing in.

## What only a signed build can show

Xcode's local store stands in for Apple in the simulator. With Apple's sandbox, on a phone, look at:

- What a purchase reports with no network, with purchases turned off in Screen Time, and for an Apple account of a country
  where the plans are not sold. The local store calls every one of them "unknown", so of the alerts that say why the
  plans did not open, the simulator shows only "not sold" and "didn't open".
- Whether `not-sold-here` comes up for a plan that is only not approved yet.
- A purchase that needs a bank's approval in the bank's own app: whether Apple's sheet is still there on coming back. In
  the simulator it goes, as a cancel, and the purchase screen is there to try again.
- The purchase by VoiceOver and by a keyboard, whose clicks should count as a person's.
- The whole way to the server and back, with a second Keel user on the same iPhone.
- `manage` for a subscription bought on another device.
