# Changing who can get into an account — expense-tracker

For an operator of the app: what it takes to add a sign-in, remove one or delete an account on a host of the app's own
sign-in, the two routes that confirm it is the person, and what that confirmation does and does not protect against.
Signing in itself is in [SIGN-IN.md](./SIGN-IN.md).

Being signed in is not enough to change who can get into an account: a session can be borrowed or stolen. Such a change
takes a **proof**, a fresh trip through the account's first sign-in (`user_identities.is_first`, never worked out from
dates), made from the session that then makes the change. Nothing uses a proof yet.

## The routes

| Route | What it does |
| --- | --- |
| `POST /api/account/sign-ins/start` | Takes `{ provider, purpose, challenge, surface }` and answers `{ authorizeUrl }`, as the public start does. `purpose` is `prove`, or `link` to add a sign-in; anything else, or any other field, is a 400 |
| `POST /api/account/sign-ins/finish` | Takes `{ handover, verifier }`. For `prove`, stamps this session with a proof and answers `{ ok: true }`. For `link`, 501 `not_available`: adding a sign-in is not built yet |

Both are signed-in routes, so a session that was ended, ran out or lost its person is refused before they run, and need
no subscription. The page reads their refusals by `code`; they are 409s, never a 401 or 403, which would make it drop
its saved copies:

- `not_first_sign_in`: the provider asked for is not the first sign-in's. Someone with no first sign-in can prove
  nothing.
- `proof_required`: this session holds no proof that counts. A `link` needs one to start, and again at its finish.
- `start_again`: the hand-over is unknown, late, spent, for a sign-in, from another session, or without its verifier.

The trip is the same as a sign-in's, with the person and their session on its row from the start. Its callback finds,
claims and creates nobody, and keeps only the provider's id of the sign-in that came back, which the finish deletes. For
`prove` it accepts the first sign-in alone, and any other ends in `/#sign-in-error=not-first`. The public redeem refuses
both kinds, and the finish here refuses a sign-in's, so neither can stand in for the other. Starts are counted as the
person's own, together with those from browsers they have signed in on
([how often](./SIGN-IN.md#signing-in)).

## The proof

A proof (`functions/_shared/auth/proof.ts`) is on the session's row: when it was made and with which sign-in. It counts
for under ten minutes, in that session alone, and for one change, which clears it in the batch that makes it; of two
changes sent at once on one proof, one is made. It ends with the session, so "sign out everywhere" ends it too.

**What it protects against** is a session without the first sign-in: one that was stolen and is used somewhere else, or
one left open on a device where that Google or Apple account is not signed in.

**What it does not protect against:**

- **Code running in Keel's own page.** The server asks Google to show its account chooser (`prompt=select_account`, and
  no `login_hint`), but it is the page that goes to the address the server gives it. A script in the page can edit that
  address to `prompt=none`, which Google documents as showing no screen to someone who is signed in and has agreed to
  the app before, and the answer that comes back does not say what was shown. So the server still grants the proof.
  Only keeping scripts out of the page prevents this, which is what its Content-Security-Policy is for
  ([CONTENT-POLICY.md](./CONTENT-POLICY.md)).
- **Someone holding a device where the first sign-in's account is signed in.** With Google, choosing it is one tap.
- **A copied session cookie while a proof counts.** It is the same session, so whoever holds the copy can use the
  owner's proof within its ten minutes.

With Google, then, a proof shows that this browser is signed in to the account's first sign-in, and not that somebody
tapped. Google [does not support](https://developers.google.com/identity/siwg/security-bundle) asking for a fresh
sign-in. It can say when the person last signed in (`auth_time`), only for a published and verified app that turned it
on. Nothing here relies on it.
