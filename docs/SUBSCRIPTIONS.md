# Subscriptions: who is entitled

For contributors. How Keel decides whether a person on a session host may write: the states, the one function that
decides, its rule about errors, and the store routes that tie a purchase to a person. Who may write and what a refusal looks like is in [SIGN-IN.md](./SIGN-IN.md#who-may-write).

## The states

`getEntitlement(db, userId, now)` in `functions/_shared/entitlement/entitlement.ts` answers an `Entitlement`:

| `state` | `entitled` | `until` | When |
| --- | --- | --- | --- |
| `free` | yes | null | The person has the free mark, `users.free_reason`. It wins over any subscription |
| `trial` | yes | end of the free month | Apple says active, and the latest transaction is the introductory offer |
| `paying` | yes | end of the paid period | Apple says active, before the expiry |
| `renewing` | yes | the expiry that passed | Apple says active with auto-renew on, and the expiry passed less than 24 hours ago, in case a renewal was not heard of |
| `grace` | yes | end of grace | Apple could not take the payment and is in its billing grace period |
| `billing_retry` | no | end of grace, or of the period when there was none | Grace is over and Apple is still retrying |
| `lapsed` | no | the expiry; null with no subscription or a row it cannot read | Expired, auto-renew off past the expiry, a stored row it cannot read, or never subscribed (then `productId` is null) |
| `refunded` | no | the revocation date, or null when Apple gave none | Apple revoked the latest transaction, from that instant on |

With several subscriptions the best one counts: entitled beats not, then the later `until`. `renews` is Apple's
auto-renew flag while the subscription can still renew. `removeAfter` is 90 days after `users.not_entitled_since`
while not entitled, and null otherwise or when that column is not set.

## The function

`getEntitlement` reads D1 only: the person's `users` row, then, unless they are free, their `apple_subscriptions` rows.
It never asks Apple and reads no settings, so the site and the capture Worker, configured apart, give the same answer,
and a Sandbox purchase stored while the sandbox was accepted keeps counting until it ends. The decision itself is
`decideEntitlement` in `decide.ts`, which takes the stored rows and `now` and nothing else.

Apple's answers are stored through `writeAppleAnswer` alone, which only `recheckWithApple`
([below](#subscribing-again-from-another-sign-in)) calls. It stores an answer only when Apple signed it later than
the one held, never moves a subscription to another person, and in the same batch keeps `users.not_entitled_since`
true: cleared while entitled, and set to the moment access ended when it stops. `refreshClock` sets the column the
same way from what is already stored. `stillRenewing` lists the Production subscriptions Apple may still charge for,
which removing a person checks first.

Every date in `apple_subscriptions` is in one format, `toISOString()` (`2027-03-01T09:00:00.000Z`), so SQL can compare
two as text. Apple's millisecond dates go in through `isoFromAppleMs` and come out through `instantMs`, both in
`instant.ts`.

## Errors never entitle and never lapse

A read that fails throws: a missing table, D1 failing, or a person with no `users` row. Nothing catches it to answer
`lapsed` or `free`; the guard turns it into a 503 for a write and the page into read-only. A stored row the decision
cannot read (an unknown `status`, a date not in the format, a missing expiry) counts as not entitled, so a bad row can
close the door but never open it.

## The store routes

Three writes under `/api/store/`, which exist only on a session host (a 404 at the old address) and answer 404 while
`APPLE_BUNDLE_ID` or `APPLE_PRODUCT_IDS` is unset. A person who is not entitled may call them; they never move the
ledger's revision. The code is in `functions/_shared/store/`.

- `POST /api/store/token` answers `{ token }`, the person's newest tag, made on their first ask with
  `crypto.randomUUID()`. The app gives it to Apple with a purchase as `appAccountToken`. A `GET` is a 405.
- `POST /api/store/apple/transactions { transactionId }` claims a purchase and answers `{ entitlement }`. The id is the
  only thing read from the request; every fact stored is Apple's answer to Keel's own signed call.
- `POST /api/store/apple/refresh` asks Apple again about each of the caller's subscriptions not checked in the last
  10 minutes, in its own environment, and answers `{ entitlement }`. An ask that fails still counts as a check, so
  the 10 minutes hold. A Sandbox row is skipped while
  `APPLE_ACCEPT_SANDBOX` is off.

A claim and a refresh are counted first, 20 a minute per person in the `store-claim` lane of the sign-in counter
(`rateCounter.ts`), so a 429 comes before any call to Apple. Then a claim answers:

| Status | `code` | When | Stored |
| --- | --- | --- | --- |
| 400 | | The body is not exactly `{ transactionId }` with 1 to 64 digits | nothing |
| 404 | `not_found` | Apple does not know the transaction (with the sandbox off, a sandbox purchase ends here) | nothing |
| 422 | `other_app`, `other_product`, `sandbox_off`, `not_purchased` | Another app's purchase, a product Keel does not sell, a Sandbox answer while the sandbox is off, a Family Sharing purchase | nothing |
| 409 | `bound_elsewhere` | The purchase belongs to another Keel person; the page says to sign in with the account it was first bought with, or ask Apple for a refund | nothing |
| 503 | `try_again` | Apple failed, timed out, was busy or gave an answer that cannot be trusted | nothing |
| 200 | | Bound to the caller, or already theirs | the binding, Apple's answer, the clock |

Who a purchase belongs to is decided by `bindingFor` in `bindSubscription.ts`, from the tag Apple's answer carries
(lowercased, since `store_tokens` holds tags lowercase), the stored row and the purchase date. The bind is one
statement in one batch with the person's clock, and the row is read back: anything but the caller is a 409, so two
claims at once cannot both win. Apple's full answer (Get All Subscription Statuses) is then stored through
`writeAppleAnswer`; if Apple cannot give it, the row keeps what the claimed transaction said. A purchase just bound
is then stamped at Apple with the caller's newest tag (Set App Account Token), so it names them from then on; a
failed stamp is logged and changes nothing.

Apple's pages do not say whether subscribing again after a lapse keeps the original transaction id. If it does, the
row moves from the sign-in where it lapsed to the one that paid, but only for a purchase that carries the caller's own
tag, made after the row's expiry, while the row is still not entitled and unchanged since it was read; in the same
batch the first sign-in's clock starts at that row's end if it was not running. A purchase in
the sandbox on staging will tell which case production sees; record it here when it has been tried.

### Subscribing again from another sign-in

A claim and a refresh both store Apple's full answer through `recheckWithApple` (`recheck.ts`), which leaves one
answer alone. Say Ana's subscription ended and the same Apple account subscribes again from Ben's sign-in. With the id
kept, Apple's answer about Ana's row is then about Ben's purchase. Stored, it would make Ana's row active, an active
row never moves, and Ben, who paid, would be refused for good. So when the purchase carries another existing person's
tag and that person's claim would move the row (`bindingFor` decides, for both), nothing is stored.

Until Ben's claim arrives, neither sign-in may write: Ana stays as she was when hers ended, with her 90 days still
running, and Ben has no subscription yet. That is seconds when the app claims at the purchase, and has no limit if Ben
never opens the app again. If his account is removed, the purchase is nobody else's and the next answer is stored for
Ana. A row still active stays its holder's whatever tag its purchase carries.

One case falls on the wrong side. Ben's sign-in changes the plan of Ana's active subscription, so its purchases carry his
tag; later the card fails past its grace, then recovers. That looks the same as Ben subscribing again, so it waits for
his claim, and a claim from Ana is told the purchase belongs to the other sign-in, where it does open.
