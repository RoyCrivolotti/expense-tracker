# Subscriptions: who is entitled

For contributors. How Keel decides whether a person on a session host may write: the states, the one function that
decides, its rule about errors, and the store routes that tie a purchase to a person. Who may write and what a refusal
looks like is in [SIGN-IN.md](./SIGN-IN.md#who-may-write). What the page shows of it is in
[SUBSCRIPTION-PAGE.md](./SUBSCRIPTION-PAGE.md).

## The states

`getEntitlement(db, userId, now)` in `functions/_shared/entitlement/entitlement.ts` answers an `Entitlement`:

| `state` | `entitled` | `until` | When |
| --- | --- | --- | --- |
| `free` | yes | null | The person has the free mark, `users.free_reason`. It wins over any subscription |
| `free_month` | yes | end of Keel's free month | Keel's own month runs, and no subscription entitles. It still counts beside one cancelled or refunded inside it |
| `free_month_over` | no | the day the free month ended | The month is over, no subscription entitles, and none ended after it |
| `trial` | yes | end of the free month | Apple says active, and the latest transaction is the introductory offer |
| `paying` | yes | end of the paid period | Apple says active, before the expiry |
| `renewing` | yes | the expiry that passed | Apple says active with auto-renew on, and the expiry passed less than 24 hours ago, in case a renewal was not heard of |
| `grace` | yes | end of grace | Apple could not take the payment and is in its billing grace period |
| `billing_retry` | no | end of grace, or of the period when there was none | Grace is over and Apple is still retrying |
| `lapsed` | no | the expiry; null with no subscription or a row it cannot read | Expired, auto-renew off past the expiry, a stored row it cannot read, or never subscribed (then `productId` is null) |
| `refunded` | no | the revocation date, or null when Apple gave none | Apple revoked the latest transaction, from that instant on |

With several subscriptions the best one counts: entitled beats not, then the later `until`. Not entitled, the free
month's end is answered when nothing ended after it. `renews` is Apple's auto-renew flag while the subscription can still
renew. `removeAfter` is 90 days after `users.not_entitled_since` while not entitled, or after the free month's end when
that is later or the column is empty, and null when there is neither.

## The function

`getEntitlement` reads D1 only: the person's `users` row, then, unless they are free, their `apple_subscriptions` rows.
It never asks Apple and reads no settings, so the site and the capture Worker, configured apart, give the same answer,
and a Sandbox purchase stored while the sandbox was accepted keeps counting until it ends. The decision itself is
`decideEntitlement` in `decide.ts`, which takes the stored rows and `now` and nothing else.

Apple's answers are stored through `writeAppleAnswer` alone, which only `recheckWithApple`
([below](#subscribing-again-from-another-sign-in)) calls. It stores an answer only when Apple signed it later than
the one held, never moves a subscription to another person, and in the same batch keeps `users.not_entitled_since`
true: cleared while entitled, and set to the moment access ended when it stops. `refreshClock` sets the column the
same way from what is already stored. The free mark is given and taken back by hand with `npm run entitlement:free`,
which moves the column with it ([OPS.md](./OPS.md#giving-someone-free-access)). `stillRenewing` lists the Production
subscriptions Apple may still charge for, which removing a person checks first.

Every date in `apple_subscriptions` is in one format, `toISOString()` (`2027-03-01T09:00:00.000Z`), so SQL can compare
two as text. Apple's millisecond dates go in through `isoFromAppleMs` and come out through `instantMs` (`instant.ts`).

## When the person is removed

Keel keeps nothing of their subscription: the rows of `apple_subscriptions` and `store_tokens` are deleted, and the
Apple subscription itself goes on until they cancel it. From then on:

- **Restore from a new account works.** With no row and no tag on file the purchase is untagged, so it is bound to
  whoever claims it first, as any untagged purchase is, and then stamped with their tag.
- **The old tag, which Apple still has, decides nothing,** since it names nobody here and tags are never given out twice.
- **A notice about it is a 200 that asks and writes nothing,** as for any subscription Keel does not hold.
- **An answer Apple was already asked for is not stored.** The insert needs the person's `users` row, so a claim, refresh
  or notice that was running cannot bring the number back.

## The free month

Keel gives the first month itself, not Apple, once per Google or Apple account and never per iPhone. The rules are in
`functions/_shared/entitlement/freeMonth.ts`, which reads no database.

- **It begins when the person starts their ledger** (`POST /api/auth/welcome`), in the same statement that writes the
  start, and is kept in `users.free_month_began_at`, which is not the start date: somebody back within the year keeps
  their old month. It ends at the same moment one calendar month later, counted in UTC: 20 December to 20 January,
  31 January to 28 February (29 in a leap year). It is over from that moment.
- **The start clears the clock**, which signing up set, so the 90 days count from the month's end. When the month a
  returning sign-in brings is over already, the clock starts at the press instead, never at a month that ended long ago.
- **A removal notes it.** Every way through `removeUser` (the person, the operator, the [daily sweep](#the-daily-sweep))
  writes, in the same batch, one row of `free_month_notes` per sign-in: a keyed one-way hash of the provider and the
  provider's own id for the account, when the month began, and the day the note goes, a year later, both moved to the
  end of their UTC day so a note matches no person's row or log line exactly (which only adds, and keeps the month's
  dates). Nothing is noted for somebody who never started. The batch is undone when a start, or a sign-in added or
  taken, lands between its reads and the batch, so no sign-in leaves without its note. A note already kept for the
  sign-in keeps the earlier begin and the later day.
- **Back within the year, no new month.** Signing up again with a noted sign-in, the start takes the noted begin: the
  days left if it still runs, none if it is over. A note past its day counts as gone, and the daily clean-up of ended
  sign-ins deletes it ([BACKUPS.md](./BACKUPS.md#what-the-same-run-clears)). The daily check for what a removed person
  left behind never touches the table.
- **Removing one sign-in in Settings**, when it is built, notes that sign-in the same way (`noteStatements`), so a new
  account with it gets no new month.
- **Linking** keeps the earlier begin and never adds time. When that ends the month the account was in, the clock is the
  day of linking. `monthAfterLinking` holds the rule for the piece that links, with what its warning shows.

The status answer carries `freeMonth` beside `entitlement`: `{ "state": "none" }`, or `state` `running` or `over` with
`began` and `ends`. Before the start it is what the start will give (`none`: a new month from the press), so the page
never promises one by itself; after it, the person's own. It is left out when it cannot be read.

**`FREE_MONTH_NOTE_KEY`** is a Pages secret of its own per environment, any random text of 32 characters or more. It is
needed only where a month is given or noted, which only a session host reaches. The first start or removal that uses it
records a keyed hash of a fixed word under it in `free_month_key`, and from then on any other key is refused, since its
notes would never be found. Missing, too short or not the recorded one, a start answers 503 `not_set_up`, the status
leaves `freeMonth` out, and removing somebody whose month began is refused, each with an error in the log saying which.
`npm run auth:remove-user` reads the key from the shell and refuses one that is not the recorded key, or a database with
none recorded; it never records one itself. **Changing the key** forgets every note, so it is done on purpose: set the new
secret, deploy, then empty both tables (`npx wrangler d1 execute <database> --remote --command "DELETE FROM free_month_key;
DELETE FROM free_month_notes"`). Starts answer 503 between the deploy and that command; the next start records the new key.

## The daily sweep

The last step of the daily Worker (`workers/backup-cron`, after the backup and its clean-up) is
`functions/_shared/sweep/entitlementSweep.ts`. Every read of it leaves out, in the query itself, a ledger carried over
from the old address, anyone with the free mark and the account Apple's reviewer signs in to; `removeUser` refuses all
three again by itself. It writes nobody's ledger at the old address. In order:

1. **Apple asked again** about at most 100 Production subscriptions, oldest check first: those that end within two days
   or have ended while Apple's last word was not final, and any not asked about in seven days. A Sandbox row is never
   asked about. Answers are stored through `recheckWithApple`, as everywhere else.
2. **Every clock kept true.** Someone with access and a clock has it cleared; someone without and an empty one has it set
   through `refreshClock`, to the end that passed or to tonight, never to the sign-up day (which would give a person found
   late no warning at all). At most 1,000 clocks are written a night, the rest the next.
3. **Who is due**: not entitled, with `removeAfter` passed, worked out by `decideEntitlement`, so Keel's free month counts
   as above. More due than `SWEEP_MAX_REMOVALS` (20 when unset; a value not a whole number fails the step): nobody is
   removed or asked about, and each is listed. The [left-behind check](./BACKUPS.md)'s 20 is the same by chance.
4. **Each one, right before**: Apple is asked again about every Production subscription of theirs. They are kept, and the
   report says why, when Apple fails in any way (`not_found` included), when its answer is about a purchase made under
   another sign-in, when that answer was not stored tonight, when Apple may still charge them (`stillRenewing`), when
   their Apple sign-in cannot be ended at Apple, or when they now have access (their clock is cleared). Somebody paying
   under another sign-in's tag (their own row in billing retry, their clock running on, Apple still taking their money)
   is kept by the first two of those whatever their row says, and by the third too while auto-renew is on. Nights kept
   for want of an answer (Apple failing, its answer not stored, Apple not set up) are counted in a row from each night's
   report (`sweepNights.ts`); from the third, the line says so and the summary counts them `stuck`.
5. **Held, not removed**: a person with a tag and no subscription. A tag is made when they tap Subscribe, and a purchase
   that never reached Keel cannot be found from it, since Apple answers by transaction and never by tag. They stay in
   every report until somebody decides.
6. **Removed** only with `REMOVE_UNENTITLED=1` and a whole backup that night, through `removeUser`'s
   `schedule` way: one batch, undone if their clock, free mark, free month, subscriptions, tags or sign-ins (any linked,
   ended or swapped) changed after the read, or a subscription of theirs was bound or answered for later. It writes the
   free-month note like any removal, and ends their Apple sign-in at Apple afterwards.

An error with one person keeps them, says so in their line, and the rest are decided. With the switch unset nobody is
removed, and each who would be is listed as `would-remove`. Each line is logged as it is decided, and a removal also
just before its batch: a `removing now` line with no later line for them means the run was cut off there, and `users`
says whether the batch was written. The report, `_reports/sweep/<date>.json` in the backups bucket, is stored even when
a step fails, saying which and who was removed before it (logged first too). By number only: days without access,
removal date, counts of payments, subscriptions and tags, the outcome. Any error fails the cron run, the only alarm.

**What one run asks of D1.** One Worker invocation may make 10,000 D1 queries on Workers Paid (a `batch()` counts as
one), shared with the backup before it ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). Counted
locally: about 4 a subscription asked about, 3 a clock written, 2 a page of 200 people, 17 to 24 a removal and 2 a
person listed as waiting, of whom only the first 100 are counted. The limits above keep a run near 4,000.

**What the Worker needs to remove people**, as secrets of `expense-backup-cron`: the store's `APPLE_*` settings (it
never takes a sandbox answer, whatever `APPLE_ACCEPT_SANDBOX` says), the four Apple sign-in settings (else anybody with
an Apple sign-in is kept), `FREE_MONTH_NOTE_KEY` (else anybody whose month began is refused), and `REMOVE_UNENTITLED=1`.
It builds only the real Apple client: a copied `APPLE_API=fake` gives it no Apple.

### Before removal is switched on

`REMOVE_UNENTITLED` stays unset until all of these are true:

- **Somebody who paid again from another Apple account is not removed.** Their subscription lapsed, they bought again
  from a different Apple account (which Apple gives a new subscription), and the purchase never reached Keel. The sweep
  asks Apple only about the row it holds, Apple truly says that one ended, and today they are removed
  (`sweepPaying.integration.test.ts` states it). What closes it: the notices route keeps the tag of each purchase
  Apple tells of that no row holds, and the sweep holds anyone whose tag is among them. Until then every `removed` or
  `would-remove` line of somebody who ever had a subscription or a tag is marked `readFirst`.
- Weeks of reports read with no surprise: every `readFirst` line, the `held` list, anyone counted `stuck`, `stopped` and
  `failed`, and how many clocks the first night set.
- **The switch goes on the site first, then on `expense-backup-cron`,** off the other way round, and is checked on both
  by hand, since neither can read the other's copy. On the Worker alone, people are removed with no warning on the page;
  on the site alone, the page names a day that passes with nobody removed.

## Errors never entitle and never lapse

A read that fails throws: a missing table, D1 failing, or a person with no `users` row. Nothing catches it to answer
`lapsed` or `free`; the guard turns it into a 503 for a write and the page into read-only. A stored row the decision
cannot read (an unknown `status`, a date not in the format, a missing expiry) counts as not entitled, so a bad row can
close the door but never open it.

## The store routes

The writes under `/api/store/` exist only on a session host (a 404 at the old address) and answer 404 while
`APPLE_BUNDLE_ID` or `APPLE_PRODUCT_IDS` is unset. A person who is not entitled may call them; they never move the
ledger's revision. The code is in `functions/_shared/store/`. Three are the signed-in person's; the fourth is
[Apple's](#notices-from-the-app-store). Never take a product id anyone has bought out of `APPLE_PRODUCT_IDS`: Keel stops
storing Apple's answers about it, so its renewals and refunds go unheard.

- `POST /api/store/token` answers `{ token }`, the person's newest tag, made on their first ask with
  `crypto.randomUUID()`. The app gives it to Apple with a purchase as `appAccountToken`. A `GET` is a 405.
- `POST /api/store/apple/transactions { transactionId }` claims a purchase and answers `{ entitlement }`. The id is the
  only thing read from the request; every fact stored is Apple's answer to Keel's own signed call.
- `POST /api/store/apple/refresh` asks Apple again about each of the caller's subscriptions not checked in the last 10
  minutes, in its own environment, and answers `{ entitlement }`. An ask that fails still counts as a check, so the 10
  minutes hold. A Sandbox row is skipped while `APPLE_ACCEPT_SANDBOX` is off.

A claim and a refresh are counted first, 20 a minute per person in the `store-claim` lane of the sign-in counter
(`rateCounter.ts`), so a 429 comes before any call to Apple. Then a claim answers:

| Status | `code` | When | Stored |
| --- | --- | --- | --- |
| 400 | | The body is not exactly `{ transactionId }` with 1 to 64 digits | nothing |
| 404 | `not_found` | Apple does not know the transaction (with the sandbox off, a sandbox purchase ends here) | nothing |
| 422 | `other_app`, `other_product`, `sandbox_off`, `not_purchased` | Another app's purchase, a product Keel does not sell, a Sandbox answer while the sandbox is off, a Family Sharing purchase | nothing |
| 409 | `bound_elsewhere` | The purchase belongs to another Keel person; the page says to sign in with the account it was first bought with, or ask Apple for a refund | nothing |
| 503 | `try_again` | Apple failed (its [history](#subscribing-again-from-another-sign-in) included), timed out, was busy or gave an answer that cannot be trusted | nothing |
| 200 | | Bound to the caller, or already theirs | the binding, Apple's answer, the clock |

Who a purchase belongs to is decided by `bindingFor` in `bindSubscription.ts`, from the tag Apple's answer carries
(lowercased, since `store_tokens` holds tags lowercase), the stored row and the purchase date. The bind is one
statement in one batch with the person's clock, and the row is read back: anything but the caller is a 409, so two
claims at once cannot both win. Apple's full answer (Get All Subscription Statuses) is then stored through
`writeAppleAnswer`; if Apple cannot give it, the row keeps what the claimed transaction said. A purchase just bound
is then stamped at Apple with the caller's newest tag (Set App Account Token), so it names them from then on. The stamp
lands on the subscription's latest purchase, so it is sent only when Apple's full answer about that one was taken as the
caller's; a failed stamp is logged and changes nothing.

Apple's pages do not say whether subscribing again after a lapse keeps the original transaction id. If it does, the row
moves from the sign-in where it lapsed to the one that paid, but only for a purchase that carries the caller's own tag,
made after the row ended (its expiry, or its refund when that came first), while the row is still not entitled and
unchanged since it was read; in the same batch the first sign-in's clock starts at that row's end if it was not running.
A purchase in the sandbox on staging will tell which case production sees; record it here when it has been tried.

### Subscribing again from another sign-in

A claim, a refresh and a notice all store Apple's full answer through `recheckWithApple` (`recheck.ts`), which leaves one
answer alone. Say Ana's subscription ended and the same Apple account subscribes again from Ben's sign-in. With the id
kept, Apple's answer about Ana's row is then about Ben's purchase. Stored, it would make Ana's row active, an active
row never moves, and Ben, who paid, would be refused for good. So when the purchase carries another existing person's
tag and that person's claim would move the row (`bindingFor` decides, for both), nothing is stored.

Until Ben's claim arrives, neither sign-in may write: Ana stays as she was when hers ended, with her 90 days still
running, and Ben has no subscription yet. That is seconds when the app claims at the purchase, and has no limit if Ben
never opens the app again. If his account is removed, the purchase is nobody else's and the next answer is stored for
Ana. A row still active stays its holder's whatever tag its purchase carries.

A refund lets the same Apple account buy again at once, and that purchase can reach Keel before any word of the refund.
Ana's row then still reads as paid for, and Apple's statuses, which hold only the latest purchase, no longer tell of the
refund. A notice cannot be waited for either, since it may come days later. So before a purchase with Ben's tag, newer
than Apple's last answer, is taken as Ana's or moved to Ben, Keel reads Apple's transaction history (Get Transaction
History), which tells every period as it stands now (`bindingOfTagged`, `holdersLastPeriod`). It is not asked when the row
had already ended by its own expiry.

What counts is Ana's last period before that purchase: the one Keel holds, or a later one with a tag of hers. If a change
of plan replaced it, the next one counts instead; Apple pays back the rest of a replaced period, and that is not a refund.

- **Refunded before the purchase, and before any later period began:** the refund is stored for Ana first, which ends her
  access and starts her 90 days at its date, and Ben's claim moves the row.
- **Not refunded, or only after it had renewed:** the purchase is a change of plan from Ben's sign-in, so it stays Ana's.
  That holds even when her row says refunded, because Apple took the refund back.
- **The history cannot be had:** nothing is decided, and the claim and the notice answer 503 and are sent again.

Five cases fall on the wrong side. In the first two, Ben's sign-in changed the plan of Ana's active subscription, so its
purchases carry his tag:

1. The card fails past its grace, then recovers. That looks the same as Ben subscribing again, so it waits for his claim,
   and a claim from Ana is told the purchase belongs to the other sign-in, where it does open.
2. Keel does not hear of a renewal for over a day. Ana's row reads as ended, and a claim from Ben takes the subscription
   she still pays for.
3. Ana's subscription ends by itself, Keel has not heard, and Ben buys within a day. Keel takes it for the renewal it was
   waiting for, so it goes to Ana, and Ben is refused for good.
4. Ben's sign-in changed the plan, the new period renewed and that one was refunded, and Keel heard of none of it. The
   refunded period has no tag of Ana's to find it by, so Ben, buying again, is refused for good.
5. Ben buys, and before he claims, Ana's sign-in changes the plan. The latest purchase then carries her tag, so it is
   stored for her and Ben is refused for good, even when every notice arrives.

## Notices from the App Store

`POST /api/store/apple/notifications` is where Apple says that someone renewed, cancelled or was refunded (App Store
Server Notifications, version 2; the address goes in App Store Connect). It needs no session, so anyone can post to it,
and the notice's signature is not checked. **A notice is therefore never believed: it is a reason to ask Apple.** It is
read for the subscription it names, the date it was signed and the app it is for; the row is found by the first, and
everything stored is Apple's answer to Keel's own call. No word of a notice is stored, so the row's `last_notice_*`
columns stay empty; what arrived and what came of it is one line in the log. In order:

| Status | When | Apple asked | Written |
| --- | --- | --- | --- |
| 404 | The store is off, its key settings are missing, or the host is not a session host | no | nothing |
| 503 | `SIGN_IN_RATE_KEY` is unset | no | nothing |
| 429 | More than 120 notices a minute from one address, or 1,200 in all in its lane | no | nothing |
| 400 | Not a notice in Apple's shape, or over 64 KB | no | the count |
| 200 | Another app's, about no subscription (Apple's `TEST`), one Keel does not hold or whose person is gone, or a Sandbox row while `APPLE_ACCEPT_SANDBOX` is off | no | the count |
| 200 | The stored answer was signed at or after the notice, and Apple was asked less than a minute ago | no | the count |
| 429 | More than 5 calls to Apple in a minute about one person, or 300 in all (lane `apple-ask`) | no | the count |
| 503 | Apple failed, does not know the subscription, or gave an answer that cannot be trusted; or the write failed | once | the counts |
| 200 | The purchase is another person's, who has [yet to claim it](#subscribing-again-from-another-sign-in) | once | the counts |
| 200 | Apple answered, and the answer now stored was signed at or after the notice | once | the row and the person's clock, unless the row holds a later answer |
| 503 | Apple answered, and the answer now stored was signed before the notice | once | the same |

Apple takes a 200 as heard. After a 4xx or a 5xx it sends the notice again, 1, 12, 24, 48 and 72 hours after the try
before (in the sandbox it never does). No notice is remembered, so one sent again is checked again, and neither order
nor repetition matters. The row is asked about in its own environment, with no fallback to the other.

"At or after the notice" compares Apple's two dates as Apple gave them. It does not use `checked_at`, which a refresh
moves when Apple fails too, nor this server's clock, which may run behind Apple's: either would lose a refund as heard.

**Two lanes by address.** Apple says its notices come from `17.0.0.0/8`, so those are counted in `apple-notify` and all
others in `apple-notify:elsewhere`, and a flood from anywhere else cannot turn Apple's away. The address is the one
Cloudflare puts on the request. It only chooses the lane; a notice from Apple's range is believed no more than another.

**What a stranger can cost.** Someone who does not know a subscription's id can make Keel count, and nothing else. Someone
who knows a real one can make Keel ask Apple what is true and store it, up to five times a minute, which changes nobody's
access wrongly. While they use up the five, a real notice is a 429, but their own next one brings its news. A check that
fails leaves `checked_at` alone, so forged notices cannot hold off the person's refresh while Apple is down; after one
that works, a refresh waits up to its 10 minutes on an answer Apple has just given.

**If a notice never arrives**, a renewal is covered by a refresh while the state is `renewing`. A refund, or a card that
recovers after its grace, has no such cover: it waits until something else asks Apple about that person.
