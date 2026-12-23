# Signing in for Apple's review

For the operator: how Apple's reviewer gets into Keel, which has no sign-in of its own for them, and what to set and
clear each time a build goes to Apple. The routes and sessions it builds on are in [SIGN-IN.md](./SIGN-IN.md).

Apple asks for a demo account with every build. Keel's only ways in are Apple and Google, so a reviewer gets a code
instead: while the secret `REVIEW_SIGN_IN_CODE` is set, the sign-in screen shows a link under its buttons,
"Reviewing Keel? Enter a code", and the code opens one account kept for review, filled with made-up data. While it is not
set there is no link, the route is a 404, and nobody can use the code.

## Each time a build goes to Apple

1. Make a code of at least 24 random characters, a new one each review: `openssl rand -base64 24`. A shorter one counts
   as no code at all.
2. Set it as the Pages secret `REVIEW_SIGN_IN_CODE` on production, with `SIGN_IN_RATE_KEY` already there (without it
   the code is not taken either). A secret applies from the next deployment, so deploy once after setting it.
3. Set `APPLE_ACCEPT_SANDBOX=1` too ([SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md)), so the reviewer's test purchase counts.
4. In App Store Connect's review notes, under the sign-in information, write something like: "On the sign-in screen,
   tap 'Reviewing Keel? Enter a code' and enter `<the code>`. The account holds made-up data and has the free month a
   new person gets; the subscription can be bought with a Sandbox account."
5. Check it once yourself: the link is there, the code opens the demo ledger, and the purchase screen can be reached
   during the free month. Until a screen of the app opens it, a build is not ready for Apple: Apple tests the purchase.

When the review is over, delete the secret and deploy again. Every session the code made ends at its next request,
for good: setting a code again for the next review does not bring an old one back.

## What the code opens

`POST /api/auth/review` takes `{ "code": "…", "surface": "web" }` as same-origin JSON. `surface` is optional and is a
start's ([SIGN-IN.md](./SIGN-IN.md#signing-in)).

| Answer | When |
| --- | --- |
| 404 | No code of 24 characters or more is set, or `SIGN_IN_RATE_KEY` is not. Nothing is read or counted |
| 429 | The sixth try in a minute from one address (60 a minute from everyone), with `Retry-After`. Writes nothing |
| 401 `wrong_code` | Anything that is not exactly the code: a wrong code, a missing one, a field the route does not take, a body that is not JSON. The same answer whatever was wrong, and nothing is written but the count |
| 200 | The right code: a session for the review person, answered as a redeem is |

Every try counts, the right code included. The code is compared as two SHA-256 hashes in constant time and never
logged; a refusal logs only that one happened.

The review person is the sign-in `('review', 'reviewer')`, which no provider can make. The first right code creates
them, fills their ledger and starts it with a **free month** from that moment, so the reviewer opens on a ledger and
not on the start screen, and can change it as a new person can. The month is given whatever the notes of removed
people say ([SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md)): every new review account gets a whole one, this account alone.
Signing in again gives no second month; once it is over a write is a 402 until a Sandbox purchase. A review weeks
after the last on the same account finds it over, unless that account was deleted in between.
They have no other sign-in, so they can never confirm it is them: they cannot add a sign-in, and deleting their account
needs no proof from them. That exemption is theirs alone (`functions/_shared/auth/reviewChecks.ts`). Once they delete
it, the next right code makes a fresh account, filled again.

## The demo ledger

The rows of `fixtures/demo-expenses.csv` and nothing else: its categories, accounts, settings, statements and payments.
The server has a copy of the file (`functions/_shared/review/demoFixtureText.ts`), which a test holds equal to it. Its
months move together so that the last is the month it is now, and a payment dated after today is left out, so the
screens open on a month with something in it whenever the review comes. It is written once, in one batch that does
nothing when the person already has a category.

## Nobody else's ledger

The review account reads and writes its own rows alone, like anybody else: `reviewKeepsOut.integration.test.ts` calls
every route as the reviewer, naming other people's rows, and holds that nothing of theirs changes or is shown. At the
old address, where Cloudflare Access lets the owner in, the code's route, its link and the account routes do not exist,
and every read answers as with no code set.

## What clearing the code does not end at once

A session ends at its next request. Until then nothing has asked about it, so a device the reviewer turned
notifications on for keeps getting them until that device reaches Keel again or the session runs out. They are about
the demo ledger.
