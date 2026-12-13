# Subscriptions: who is entitled

For contributors. How Keel decides whether a person on a session host may write: the states, the one function that
decides, and its rule about errors. Who may write and what a refusal looks like is in [SIGN-IN.md](./SIGN-IN.md#who-may-write).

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

Apple's answers are stored through `writeAppleAnswer` alone. It stores an answer only when Apple signed it later than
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
