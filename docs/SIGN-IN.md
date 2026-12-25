# Keel's own sign-in — expense-tracker

For an operator of the app: which hosts use the app's own sign-in (Google and Apple, beside Cloudflare Access), each
provider's settings and what the server does while one is missing, the sign-in routes, what a session is, who may write,
what the status route answers, and the rules the operator keeps. Changing who can get into an account is in
[SIGN-IN-CHANGES.md](./SIGN-IN-CHANGES.md), the iPhone app in [SIGN-IN-IPHONE.md](./SIGN-IN-IPHONE.md), the invariants
in [ARCHITECTURE.md](./ARCHITECTURE.md) and Cloudflare Access in [ACCESS.md](./ACCESS.md).

## Which hosts use it

`SESSION_HOSTS` is a plain Pages variable: a comma-separated list of bare hostnames, compared exactly and lowercased.
`keel.example` does not admit `keel.example.evil.test` or `evil.keel.example`. An entry with a scheme, a port, a path
or a trailing dot could never match: it is ignored, and the log says how many entries were, without naming them.

- **Unset or empty** (production and staging until it is switched on): every route answers exactly as before,
  `/api/auth/*` and `/api/account/*` are a 404, and no session, entitlement or sign-in table is read.
- **On a listed host** the session cookie decides who is asking, and the Access headers are never read. **On any other
  host** Access decides as before, and the cookie is never read. The hostname is the one Cloudflare routed the request
  by, so a request cannot choose its own check.
- To stop the app's own sign-in on a host, take the host out of the list. There is no other switch.
- Each deploy to `main` ends by asking every host in the list, on both projects, for its status with a made-up session,
  and for the test sign-in (`scripts/probe-session-hosts.mjs`). Only the 401 that says the session is not known, and a
  404, pass. Another answer is asked for again for 30 seconds, since the version before the deploy can still be served;
  a success fails at once. It runs after everything is deployed, so a failure turns the run red and undoes nothing; its
  line says what the host answered, and names the host by its place in the list, since that log is public. With no host
  listed it passes and asks nothing.

On a session host, the access-request routes (`/api/access/request`, `grants`, `groups`) and the owner's admin
routes (`/api/access/admin/*`) are a 404: who gets in there is decided by signing in, and the owner's screens stay
behind Access. The router serves a route whatever the case of the path, so these rules, and the list of writes
allowed without entitlement, compare the path lowercased, with escaped letters and digits decoded
(`functions/_shared/routePath.ts`): `/api/Access/request` is a 404 there too.

## The provider settings

Set per environment on the Pages project: its Settings, then Variables and Secrets, in the Production set and, for
branch previews, the Preview set. A secret can also be set with `wrangler pages secret put <NAME>`. None of them is in
the repo, and the capture Worker gets none.

| Name | Kind | What it is |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | variable | The Google OAuth client's id |
| `GOOGLE_CLIENT_SECRET` | secret | That client's secret |
| `APPLE_SERVICES_ID` | variable | The Services ID, Apple's `client_id` for sign-in on the web |
| `APPLE_TEAM_ID` | variable | The Apple developer team's id |
| `APPLE_KEY_ID` | variable | The id of the key enabled for Sign in with Apple |
| `APPLE_PRIVATE_KEY` | secret | That key's `.p8` file (a PKCS#8 P-256 key) |
| `SIGN_IN_RATE_KEY` | secret | Any long random text. It keys the hash an address is counted under; unset, no sign-in starts |

**Google.** In the Google Cloud console, APIs and Services, Credentials: an OAuth client ID of the type "Web
application". Its page shows the client id and the secret.

Each provider sends the person back to a fixed address on the host they started from, which must be registered with
it exactly, once per session host: `https://<host>/api/auth/google/callback` among the Google client's authorised
redirect URIs, and `https://<host>/api/auth/apple/callback` among the Services ID's return URLs.

**Apple.** In the Apple developer account, Certificates, Identifiers and Profiles: the Services ID's identifier, and a
key with Sign in with Apple enabled, whose id is shown beside it. The `.p8` file can be downloaded once, when the key is
made. Its contents may be pasted with or without the `BEGIN` and `END` lines, and with line breaks either kept or
written as `\n`. The team id is on the account's Membership page.

Apple asks for a "client secret" that is a short signed token, not a fixed value. The server makes one from the key for
each call to Apple and lets it live five minutes, so there is nothing to renew: a new key means a new `APPLE_KEY_ID`
and `APPLE_PRIVATE_KEY`, and nothing else.

The keys that check what Google and Apple send back are the ones each publishes at a fixed address in the code. No
setting changes where they come from.

## While a setting is missing

A provider is configured only when every one of its settings is set and not blank. Until then it is not offered, and
anything that would call it answers 503; the log names the missing setting and never prints a value. An
`APPLE_PRIVATE_KEY` that is not a P-256 key is treated the same way. One provider missing never affects the other, and
a half-configured provider never falls back to something weaker.

The names must be spelled exactly: a misspelled name, or a value saved in the Preview set only, reads as not set.

## Signing in

The routes below answer on a session host only (a 404 anywhere else). With the App Store's notices
([SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md#notices-from-the-app-store)) they are the only ones there that need no session: the
list is `functions/_shared/auth/publicRoutes.ts`.

| Route | What it does |
| --- | --- |
| `GET /api/auth/ways` | `{ providers, review, test }`: the providers whose every setting is present (none without `SIGN_IN_RATE_KEY`), in `review` whether Apple's reviewer's code is taken, and in `test` whether the test sign-in is on. Reads no database |
| `POST /api/auth/start` | Takes `{ provider, challenge, surface }` as same-origin JSON and answers `{ authorizeUrl }`, the provider's page for this trip. Any other field, `mode` included, is a 400. A provider not configured, or `SIGN_IN_RATE_KEY` unset, is a 503 naming the setting. `surface` is where the person is, as the page judges it: `web` (a phone or tablet browser, or a Home Screen app), `computer` (a browser on a computer) or `ios` (the iPhone app, a 503 until [its setting](./SIGN-IN-IPHONE.md#setting-it-up) is there). It decides [how long the session may go unused](#sessions); the server never guesses it, and nothing after the start can change it |
| `GET /api/auth/google/callback` | Google sends the person back here |
| `POST /api/auth/apple/callback` | Apple posts a form here from its own site, so it is exempt from the same-origin JSON rule, for that method and path alone |
| `POST /api/auth/redeem` | Takes `{ handover, verifier }` as same-origin JSON and makes the session: sets the session cookie and the device mark, and answers `{ ok, account, isNew }`, with both as in [the status answer](#the-status-answer), so the page knows whose session it holds before it asks anything else. `pushDevices`, optional, lists the ids of the page's own push devices (at most 10), whose [notifications](./PUSH.md#what-is-stored) go on in the new session; an id that is not the person's changes nothing and is not mentioned. Any other field is a 400. A refusal is the same 401 whatever the reason, and names nobody |
| `POST /api/auth/dev` | The test sign-in, for local work only: a 404 on every deployed host ([below](#the-test-sign-in)) |
| `POST /api/auth/review` | Apple's reviewer's code, a 404 while none is set ([SIGN-IN-APP-REVIEW.md](./SIGN-IN-APP-REVIEW.md)) |

A trip is a row in `sign_in_flows`, keyed by the SHA-256 of the `state` sent to the provider, and lives ten minutes.
The callback claims it in one statement, so a state that is unknown, used, late or for the other provider claims
nothing, writes nothing and calls no provider. It then exchanges the code at the provider's token endpoint (Google's
with the PKCE verifier kept on the row), checks the ID token that comes back against the trip's nonce, and finds the
person by the provider's own id for them, or creates them with this sign-in as their first. The `id_token` and `user`
fields Apple also posts are not read. Signing in with a provider never joins two people because their addresses match.

**The carried-over ledger** (a `users` row with `legacy_owner`, made by migration 0049 for each ledger kept at the old
address) is opened by Google alone, once, by its address (`functions/_shared/auth/findUser.ts`). A Google sign-in nobody
has used before, whose address, trimmed and lowercased, is that row's key (an address with anything but plain ASCII in
it is never compared: Unicode lowercasing turns the Kelvin sign into `k`, and trimming drops a no-break space):

- **claims it** when Google can vouch for the address: Google says it is verified, and it ends in `@gmail.com` or the
  token names a Workspace domain (`hd`). The sign-in is attached as the row's first sign-in, and from then on it is
  found by Google's own id for the account. The address is never used again to find anyone, so it no longer matters
  what address the account's token carries. The log says `claimed` with the person's number;
- is refused with `different-account` when another Google account has claimed it. The database allows one first
  sign-in per person, so of two first sign-ins that arrive at once, one claims and the other is refused;
- is refused with `needs-help` when Google cannot vouch for the address (any other domain, without `hd`): anyone can
  register such an address as a Google account without holding its mailbox.

A refusal creates nothing, and there is no table or script for it. Apple never opens a ledger by its address: an Apple
sign-in whose address is a carried-over ledger's is a new person like any other, and the page shows them the
[new-ledger screen](./SIGN-IN-NEW-LEDGER.md), which tells someone who already uses Keel to sign out and use the sign-in they used before.

**If the operator's own claim is refused.** It cannot happen for a Gmail address, short of Google giving that address
to a second account. If it does, the one hand edit these rules allow is to attach his own Google account to his own
carried-over row, after he has seen the refusal himself. The account's id comes from Google, never from a log: he reads
the `sub` of his own account (Google's userinfo for a token he signed in for, as the OAuth Playground shows it). A
refused claim logs no Google id on purpose: on a `different-account` refusal it would be the other account's, the one
that must never be attached. With `<db>` the production database, `<address>` the row's key, `<id>` the number the
first statement gives and `<handle>` new random text, as
`node -e "console.log(crypto.randomBytes(16).toString('base64url'))"` prints it:

```bash
npx wrangler d1 execute <db> --remote --command "SELECT u.id, count(i.subject) AS sign_ins FROM users u LEFT JOIN user_identities i ON i.user_id = u.id WHERE u.legacy_owner = '<address>' GROUP BY u.id"
npx wrangler d1 execute <db> --remote --command "INSERT INTO user_identities (provider, subject, user_id, handle, email, is_first, added_at, last_used_at) VALUES ('google', '<sub>', <id>, '<handle>', '<address>', 1, datetime('now'), datetime('now'))"
```

Run the second only if the first answers one row with `sign_ins` 0. The database refuses it if the row already has a
first sign-in, or if that Google account is already someone's sign-in. He then signs in with Google, which finds the
row by that `sub`.

Every callback ends in a 303 to the app on the same host: `/#signed-in=<code>`, a hand-over code that lives two minutes
and is redeemed with the verifier the page kept (below), or `/#sign-in-error=` with `cancelled`, `failed`, `unavailable`
(the provider could not be reached or is not configured), `different-account` or `needs-help` (the two refusals above),
or `not-first` ([SIGN-IN-CHANGES.md](./SIGN-IN-CHANGES.md)). A trip of the iPhone app ends at [an address the app
takes](./SIGN-IN-IPHONE.md#how-a-trip-ends). Nothing in the request chooses where the person goes. The log carries the
provider, the outcome and the person's number, never a code, state, token or address. Google's redirect puts its code
and state in the callback's address, which Cloudflare's own request logs may record. That is accepted because each works
once, the trip is spent by the time the log is written, and the code dies within minutes and is no use without the
client's secret and the PKCE verifier, which never leave the server.

**The hand-over.** Redeeming it is the only way a sign-in with a provider becomes a session. The trip's row is read
and deleted by one statement, so a code works once whatever happens next: late (two minutes), a wrong verifier, or a
trip started for something other than signing in, each is a 401 and the code is spent. The verifier is compared, by
its SHA-256, with the challenge the start was given, in constant time. A code the server never issued costs one
statement and writes nothing. The log says which check failed and the person's number, never the code or verifier.

**The device mark** is a second cookie a redeem leaves: `__Host-keel_seen` (`keel_seen` on `localhost`), `HttpOnly`,
`SameSite=Lax`, for 400 days. It names the person who signed in by a keyed hash of their number under
`SIGN_IN_RATE_KEY`, followed by a keyed hash of that, so it is the same in each of their browsers and only the server
can tell whose it is. It is not a session, and stays after signing out. Its one use is choosing the lane below. A mark
the server did not make counts as none; changing `SIGN_IN_RATE_KEY` makes every mark count as none, which only puts
everyone back in the other lane until they next sign in.

**How often.** A start is counted per minute in `sign_in_attempts`, in two lanes: a browser with a device mark is
counted as the person the mark names, 10 a minute however many browsers or marks they have, and any other by its IPv4
address or IPv6 /64, 10 a minute. Each lane takes 300 a minute in all, so a flood of strangers fills only theirs, and
filling the first takes 30 people who have signed in. Over either is a 429 with `Retry-After`, never a 503, and a
refused start writes nothing. The check and the count are one statement in the start's own batch, so starts sent all
at once get no more through. The counter holds a keyed hash of the mark or the address block, never either itself; a
request with no address shares one key. Counts older than an hour, and trips past their time, are deleted by the first
start of each minute.

### The test sign-in

`POST /api/auth/dev` takes `{ "email": "<any address>" }` as same-origin JSON and signs a test person in with no
provider, answering as a redeem does. It lets anyone in who asks, so it exists only when both of these hold, and is a
404 otherwise, before anything the request carries is read (`functions/_shared/auth/devSignIn.ts`):

- the request was routed to a local development host: `localhost`, `127.0.0.1` or `[::1]`, and no other name. That is
  the address of the request, never its `Host` or a forwarding header, so no request to a deployed host can claim it;
- `AUTH_DEV_SIGN_IN` is exactly `1`. `npm run dev:local` sets it. Never set it on a Pages project: it would change
  nothing there, and a test fails if a file that is deployed from names it.

The same address is the same person each time. It is a sign-in of its own kind (`test`), so whatever address it is given
it never opens the ledger of someone who signs in with Google or Apple, nor a carried-over one.

With `"surface": "computer"` beside the address it makes a computer's session; left out, it is `web`. `pushDevices`
is a redeem's. With `"proof": true`, the session also holds a proof ([SIGN-IN-CHANGES.md](./SIGN-IN-CHANGES.md)) that it
is the person, which a test person cannot get from Google or Apple: a 409 for anyone whose first sign-in is one of those.

`npm run dev:local` is where it is used: `http://localhost:8788` is a session host there, over a database kept in
`.wrangler/state` on this machine. Each start applies the migrations that database lacks. `config/dev.json` only names
it: nothing the command runs opens a database on Cloudflare, and the shell's Cloudflare token is kept from it.

```bash
curl -c jar -H 'Content-Type: application/json' -d '{"email":"test.person@example.com"}' http://localhost:8788/api/auth/dev
curl -b jar http://localhost:8788/api/access/status
```

A new person has to [start a ledger](./SIGN-IN-NEW-LEDGER.md) first, and their writes are a 402 until they are entitled ([below](#who-may-write)). The same server on
`http://127.0.0.1:8788` is not a session host and answers as the old address does, by the Access header set by hand ([ACCESS.md](./ACCESS.md)).

## Sessions

The cookie is `__Host-keel_session` (`keel_session` on `localhost`, which has no https), `Secure`, `HttpOnly`,
`SameSite=Lax`, for 400 days, holding 32 random bytes. The database keeps only its SHA-256, so a copy of the database
holds nothing that can be replayed. The cookie outlives every session so the next sign-in can say which it replaces:
anyone else's [notifications](./PUSH.md#what-is-stored) there end. A session lives 60 days from its last use, or 7 days
when its `surface` is `computer`, since someone else may use that browser next; never more than a year from its start.
Its last use is written at most once a day, or once an hour on a computer. A use just after a written one is not
written, so each stored limit has that interval on top: a session ends between 60 and 61 days after the last use, or 7
days and 7 days and an hour on a computer, never sooner. A stored `surface` the code does not know is a `computer`.

| The request carries | Answer |
| --- | --- |
| No cookie, or a value that is not 43 base64url characters | 401 `WWW-Authenticate: Keel-Session`, before the database is asked anything |
| A session never issued, unused for longer than it may be, or a year old | 401 `Keel-Session`: the page keeps its saved copy read-only |
| A session ended on purpose, or whose person is gone | 401 `Keel-Session-Ended`, with the word of why as `code` when one was recorded: the page drops what it kept |
| A live session | the route runs as that person. On a phone every request is a use; on a computer only the status question is, and not with `?unattended`, which the page adds when nobody is there. A tab left open reads the payments to review by itself, at midnight and after a push, and that would keep the session for ever |

| Route | What it does |
| --- | --- |
| `POST /api/auth/sign-out` | Ends this session, and deletes this device's push subscription when the body names it (`{ pushDevice }`, optional). Clears the cookie; the device mark stays |
| `POST /api/auth/sign-out-everywhere` | Ends every session of the person, this one included, and deletes every push subscription of theirs. Removes no sign-in |

Both are signed-in routes: a request without a live session is refused before they run, with the cookie cleared all
the same. They are POSTs, never links, and leave the ledger's revision alone.

Ending a session on purpose (`functions/_shared/auth/sessions.ts`) marks its row with `ended_at` and one word of why
(`signed-out`, `everywhere`, `removed`, `connected`). Every row, one that ran out included, stays its year at least, so
a device that still holds the cookie is told when it next reaches the server. A person is removed in one batch:

1. their sessions are ended and let go (`endSessionsOfRemovedPerson`: `user_id` set to NULL, with the ended mark and
   its word);
2. everything they saved goes, then their sign-ins;
3. their `users` row goes.

The foreign keys refuse any other order ([who may remove whom](./SIGN-IN-CHANGES.md#removing-a-person)). A device that never reaches the server again keeps its copy: nothing remote
can clear a phone that stays offline.

## Who may write

On a session host every read works, and a write (any method but `GET`, `HEAD`, `OPTIONS`) needs the person to be
entitled, asked of `getEntitlement` (`functions/_shared/entitlement/entitlement.ts`): by the free mark
(`users.free_reason`) or by an Apple subscription, as [SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md) describes.

- A write by someone not entitled is **402** `{ "code": "subscription_required" }`, never 403, which the page reads as
  "refused, drop your saved copies".
- A failed read of the entitlement is **503**, never a pass.
- The writes allowed without it are one list, `functions/_shared/entitlement/allowedWrites.ts`: leaving, confirming a
  new ledger, the account's own sign-in routes, deleting the account, deleting a capture key or a push subscription,
  and anything under `/api/store/`. A route not on the list is refused until it is named there.
- There is no setting that turns the guard off. On an Access host it is never asked, so the old address cannot be
  refused by it.

## The status answer

`GET /api/access/status` on a session host answers, for the signed-in person:

| Field | Meaning |
| --- | --- |
| `status` | always `allowed` |
| `via` | `session` |
| `account` | the key the person's data is stored under: the old address for a carried-over ledger, `u<number>` otherwise |
| `email` | an address to show, or null |
| `groups` | Expenses only |
| `entitlement` | `state`, `entitled`, `until`, `renews`, `productId`, `removeAfter`, and `plan`: `monthly` or `yearly` where `APPLE_PRODUCT_PLANS` names a product `APPLE_PRODUCT_IDS` lists, otherwise null, for the page's words alone; and `removalOn`, whether `REMOVE_UNENTITLED` is `1` on the site, which the page needs before it names `removeAfter` (the daily Worker removes by its own copy, read by the same `removalSwitch.ts`, so it is set on both, the site first); left out when it could not be read, which the page treats as read-only. `freeMonth` beside it is [the free month](./SUBSCRIPTIONS.md#the-free-month), left out the same way |
| `isNew` | true until the person has [started a ledger](./SIGN-IN-NEW-LEDGER.md), and everything else is a 409 till then; never for a carried-over one |
| `sessions` | how many live sessions the person has |
| `idleDays` | how many days the session that asked may go unused, 7 or 60: how long the page may keep its saved copy without an answer |
| `signIns` | each sign-in: `id` (a random handle, never the provider's own id for the person), `provider`, `email`, `addedAt`, `first` (true for exactly the stored first sign-in), `recent` (not the first, and added in the last 7 days) |

At the old address the answer is unchanged, byte for byte, and has none of `via`, `entitlement` or the fields after
it. `statusAccessHost.integration.test.ts` holds a snapshot of it.

What the page does with these answers, and with a 401 or a 402, is in [SIGN-IN-BROWSER.md](./SIGN-IN-BROWSER.md).

## What the operator may do, and what he never does

The operator holds the database and the scripts, so his rules are part of who can get in: a stranger who knew only an
address could otherwise write to him and have a ledger deleted, or restored onto their own sign-in.

1. **Changes to who gets in are made by the person, in the app, with their first sign-in.** Deleting an account,
   adding or removing a sign-in: the operator does none of these on request, by email or otherwise. A person who
   can sign in with their first sign-in can do it themselves; one who cannot is the lost-first case below.
2. **The one thing the operator does on request is bring a removed ledger back**, and only for someone who signs in,
   at the time, with the sign-in that was the removed account's **first**. How he sees it: the `_system` export of the
   day before the removal names that identity (`provider`, `subject`, `is_first = 1`); he asks the person to sign in
   to Keel with it now, and reads, from the database, that the person's new user holds that same
   `(provider, subject)` with `last_used_at` within the last few minutes. Both are read-only queries, written out in
   [BACKUPS.md](./BACKUPS.md#bringing-one-removed-person-back) beside the restore. If either does not hold, he does nothing.
3. **Lost first sign-in: nothing.** Someone who can no longer use their first sign-in keeps signing in with their
   others, reads and exports, and cannot change who gets in. To end the account they cancel their subscription; it is
   removed by the 90-day rule. Someone whose only sign-in was that one has lost the account, as with any lost login.
   Keel has nothing to check an identity against, so an exception would be an opening for anyone who writes
   convincingly.
4. **What he decides himself**: removing an account for abuse (`auth:remove-user`, with its renewing-subscription
   refusal), the free mark, ending someone's sessions. None of these is ever done because a third party asked.
5. **Never**: acting on an email or a name alone; editing `user_identities`, `is_first`, `added_at` or
   `legacy_owner` by hand (attaching his own Google account to his own carried-over row, as written out above, is the
   only exception); attaching a sign-in to an account; restoring a ledger onto a sign-in that was not the removed
   account's first.

The maintainer is the operator. There is no support desk; these rules are what he follows when a message arrives.
