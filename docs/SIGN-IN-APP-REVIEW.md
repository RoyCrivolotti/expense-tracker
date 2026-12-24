# Signing in for Apple's review

For the operator: how Apple's reviewer gets into Keel, which has no sign-in of its own for them, and what to set and
clear each time a build goes to Apple. The routes and sessions it builds on are in [SIGN-IN.md](./SIGN-IN.md).

Apple asks for a demo account with every build. Keel's only ways in are Apple and Google, so a reviewer gets a code
instead: while the secret `REVIEW_SIGN_IN_CODE` is set, the sign-in screen shows a link under its buttons,
"Reviewing Keel? Enter a code", and the code opens one account kept for review, filled with made-up data. While it is not
set there is no link, the route is a 404, and nobody can use the code.

## Each time a build goes to Apple

1. Make a code of at least 24 random characters, a new one each review: `openssl rand -base64 24`. A shorter one counts
   as no code at all. Never set the last review's code again: a session made under it that has not asked anything
   since would work again.
2. Set it as the Pages secret `REVIEW_SIGN_IN_CODE` on production, with `SIGN_IN_RATE_KEY` already there (without it
   the code is not taken either). A secret applies from the next deployment, so deploy once after setting it.
3. Set `APPLE_ACCEPT_SANDBOX=1` too ([SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md)), so the reviewer's test purchase counts.
   It is not only the reviewer's: while it is on, **anyone** signed in on production who buys with a Sandbox (test)
   Apple account is entitled until that purchase ends, a few hours later, without paying. Before setting it, check that
   it is off in the Pages settings, so you know it was off before the review. Once the review is over (below), check
   that the only Sandbox purchases are the reviewer's:
   `SELECT user_id, product_id, expires_at FROM apple_subscriptions WHERE environment = 'Sandbox'` should name only
   the review account, `SELECT user_id FROM user_identities WHERE provider = 'review'`, or none. A number with no
   `users` row is an account deleted since, such as a review account the reviewer deleted.
4. In App Store Connect's review notes, under the sign-in information, write something like: "On the sign-in screen,
   tap 'Reviewing Keel? Enter a code' and enter `<the code>`. The account holds made-up data. Adding or changing
   anything needs the subscription, which a Sandbox account can buy."
5. Check it once yourself: the link is there, the code opens the demo ledger, and the purchase screen can be reached
   from it. Until a screen of the app opens it, a build is not ready for Apple: Apple tests the purchase.

When the review is over, delete the secret, set `APPLE_ACCEPT_SANDBOX` back to off, and deploy again. A review
session keeps a keyed hash of the code it was made under (never the code), and ends at its first request under any
other code or none, for good: clearing the code, or setting the next review's, closes every earlier one.

## What the code opens

`POST /api/auth/review` takes `{ "code": "…", "surface": "web" }` as same-origin JSON. `surface` is optional and is a
start's ([SIGN-IN.md](./SIGN-IN.md#signing-in)).

| Answer | When |
| --- | --- |
| 404 | No code of 24 characters or more is set, or `SIGN_IN_RATE_KEY` is not. Nothing is read or counted |
| 429 | Any try, right code or wrong, from an address (an IPv4 address or an IPv6 /64) that has had five wrong tries this minute: the body is not read and nothing is written. Or a wrong try once there have been sixty from everyone this minute, which still counts against its own address. Both with `Retry-After` |
| 401 `wrong_code` | Anything that is not exactly the code: a wrong code, a missing one, a field the route does not take, a body that is not JSON. The same answer whatever was wrong, and nothing is written but the count |
| 200 | The right code: a session for the review person, answered as a redeem is |

Each try is counted against its address before the code is looked at, and given back if the code is right, so only
wrong tries count. An address past its five is held until its minute is over, so a guesser there is answered five
times a minute. The sixty from everyone is counted only once the code is found wrong, so tries from other addresses can
never keep the reviewer out. A reviewer who mistypes five times waits a minute, and the screen says so ("Too many
attempts. Wait a minute and try again."). Somebody behind the same address, such as one office or one mobile carrier's
shared address, could hold the reviewer out the same way, a minute at a time, by trying wrong codes there. Across many
addresses a guesser still learns "wrong" from every answer, which is why the code is long and random. The code is
compared as two SHA-256 hashes in constant time and never logged; a refusal logs only that one happened.

The review person is the sign-in `('review', 'reviewer')`, which no provider can make. The first right code creates
them, fills their ledger and starts it, so the reviewer opens on a ledger and not on the start screen. They are **not
entitled**: they can see everything, and a write is a 402 until they buy the subscription with a Sandbox account.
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
