# Starting a new ledger

For an engineer changing what somebody sees, or may reach, after signing in for the first time on a host of the app's own
sign-in. Signing in itself is in [SIGN-IN.md](./SIGN-IN.md). Nothing here exists at the old address.

A sign-in nobody has used before makes a person and no ledger. The status answer says `isNew`, and the page shows "A new
ledger" in place of the app: which account this is, what to do for somebody who pressed the other button than last time,
one button that starts the ledger and accepts the terms, and a way to sign out. Keel cannot know that two sign-ins are one
person, whatever their addresses, so that screen says the same to everybody and never that it recognised them.

## Nothing before the press

Until the ledger is started, every route of a session host but seven answers **409** `{ "code": "ledger_not_started" }`,
reads included, the store's too, whether or not the person may write. Three are for this screen: the status, the start and
`sign-out`. Four let them delete the account, which anybody may: `GET` and `DELETE /api/account`, and the start and finish
of the trip that proves it is them, a fresh proof being needed as for anyone. That start refuses `purpose: link` with the
same 409, so no sign-in can be added to an account with no ledger. The list is in `functions/_shared/auth/startedGuard.ts`,
which the middleware asks before entitlement, so a new route is closed until it is named there. It is a 409 because the
page drops its saved copies on a 401 or 403, and turns read-only on a 402.

So whoever signs out again leaves a person with a sign-in and nothing under their key. That emptiness is relied on: a
removed ledger is [brought back](./BACKUPS.md#bringing-one-removed-person-back) only into one that holds nothing. Never give
a new person rows of their own, such as default categories, before they have started. Starting adds none either.

A ledger carried over from the old address has been started by definition (`hasStartedLedger` in `src/domain/users.ts`),
whatever its row says, and is never refused.

## `POST /api/auth/welcome`

Takes an empty body or `{}`; any field is a 400. In one statement it writes when the ledger was started
(`users.welcomed_at`) and which version of the terms was accepted by it (`users.terms_version`), and answers `{ "ok": true }`.
It works once: pressed twice, from two tabs, or again after an answer that was lost, it answers the same and the first date
and version stay. Somebody removed meanwhile gets 401 `Keel-Session-Ended`. It needs no subscription and leaves the ledger's
revision alone.

**The version is the date on the terms page**, `TERMS_VERSION` in `src/domain/terms.ts`, and `draft` while that page has no
date yet. The server writes its own and takes none from the page. A test holds the constant to the page, so a new date on
one changes the other in the same pull request. Change the date with every change of the terms that people should have to
accept; nobody who accepted an earlier version is asked again.
