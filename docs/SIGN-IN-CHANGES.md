# Changing who can get into an account — expense-tracker

For an operator of the app: what it takes to add a sign-in, remove one or delete an account on a host of the app's own
sign-in, the two routes that confirm it is the person, what that confirmation does and does not protect against, how
somebody deletes their account, and how a person is removed.
Signing in itself is in [SIGN-IN.md](./SIGN-IN.md).

Being signed in is not enough to change who can get into an account: a session can be borrowed or stolen. Such a change
takes a **proof**, a fresh trip through the account's first sign-in (`user_identities.is_first`, never worked out from
dates), made from the session that then makes the change. Deleting the account is the one change that uses a proof so far.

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
- `ledger_not_started`: a `link` from somebody who has not started a ledger ([SIGN-IN-NEW-LEDGER.md](./SIGN-IN-NEW-LEDGER.md)).
  A `prove` is open to them, since deleting the account needs one.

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

## Deleting one's own account

| Route | What it does |
| --- | --- |
| `GET /api/account` | What deleting would not stop: `{ renewing, captureKey }`. Needs no proof |
| `DELETE /api/account` | Deletes the caller's account and everything in it, at once. Takes no body. Answers `{ ok: true, renewing, captureKey, photosLeft, appleTold }` and clears the session's cookie and the device mark |

Both exist on a host of the app's own sign-in alone, and need no subscription. Both read what only the person can stop, the
second just before the rows that say it are deleted:

- `renewing`: each subscription of theirs that Apple goes on renewing, as `{ productId, renewsAt, status }`. Test purchases
  are in it, since Apple's reviewer has to be told too, and so is one hidden by the free mark. It is what Keel has stored:
  a cancellation Keel has not heard of yet still shows.
- `captureKey`: whether a Shortcut on their phone may go on sending to Keel. True with a capture key that is not revoked, or
  with a revoked one that was used; the daily clean-up forgets the use 30 days after a key is revoked.

The proof is all that stands before the deletion. It is asked for before anything else, and used up by the batch that deletes
(`changeWithProof`). A refusal with a `code` changed nothing, keeps the proof and can be sent again:

| Answer | When |
| --- | --- |
| 400 `body_not_allowed` | the request has a body. Refused before the proof is looked at, which stays |
| 409 `proof_required` | this session holds no proof that counts |
| 409 `carried_over` | the ledger came from the old address: only [the operator's command](#removing-somebody-by-hand) removes one |
| 503 `not_set_up` | they have photos and `RECEIPTS` is not bound, an Apple sign-in and Apple's settings are missing or unreadable, or a free month and no usable `FREE_MONTH_NOTE_KEY` (missing, too short, or not the recorded key). The answer only says that deleting is not available; the log names the setting |
| 500 `nothing_deleted` | anything else that failed, with the person seen to be still there |
| 401 `removed` | they are already gone, by another request or an earlier try whose answer was lost. Read it as done |

Any other error, one with no `code` or no answer at all, says nothing about what happened. Ask `GET /api/access/status`
then: 401 `removed` means it was done.

Once the person is gone nothing is an error. `photosLeft` is how many photos may have stayed, null when that cannot be said.
`appleTold` is false when an Apple sign-in could not be ended at Apple, because Apple refused, did not answer within five
seconds, or never gave a token for it; the person can end it in their Apple Account settings. Apple is asked once, since
the tokens go with the sign-ins, and the log has each call that failed, without its token.

### On the page

Settings, Account has a part of its own for it, at a host of the app's own sign-in only (`DeleteAccountSetting`), and
never on the screen of somebody who has not started a ledger. It reads `GET /api/account` to say whether a subscription
goes on, then opens a window from its own chunk: the subscription first when Apple would charge or Keel can't tell, then
what deleting means and the trip to the first sign-in (`startProof`), which leaves the page. The page loaded on the way
back finishes the trip on the finish route, never the redeem, and opens Settings, Account on the last question
(`noteProof`). Its red button waits until the sheet stands still. The deletion goes to `fetch` itself rather than through
`send`, so that the answer that the person is gone does not close the app before the screen that says so is up; that
screen then takes the place of everything the gate shows (`showDeleted`) until Done, and the browser drops everything it
keeps of them as for an ended session. A reload loses it, and the sign-in screen says the account was deleted. So does the
next start when the tab was closed before it heard ([how](./SIGN-IN-BROWSER.md#when-nobody-heard-the-answer)).

## Removing a person

`removeUser(env, userId, how, run)` in `functions/_shared/auth/removeUser.ts` is the only code that does it, apart from
[a reset of staging](./OPS.md#deleting-the-copies-an-older-version-made), which refuses production. `how` says who is asking, and the rules are checked in the function, whatever its caller checked:

| `how` | For | Refused for |
| --- | --- | --- |
| `asked` | [the person, deleting their own account](#deleting-ones-own-account) | a ledger carried over from the old address, which could never be started again |
| `operator` | the old address's Revoke and Expenses switch, and [`npm run auth:remove-user`](#removing-somebody-by-hand) | someone Apple may still charge (`stillRenewing`), unless the caller says `evenIfRenewing` |

Either is refused for a number nobody has, for the operator's own ledger (`OWNER_EMAIL`; with that unset, for every ledger
from the old address), for someone with photos while the `RECEIPTS` bucket is not bound, and for someone whose free month
began while `FREE_MONTH_NOTE_KEY` is not set, too short or not the key the notes are kept under. The old address has no such
refusal for photos: it says in the log that they stayed. A refusal is thrown and changes nothing.

1. The rules are checked and the keys of the photos read.
2. One batch, which `run` sends as one transaction: a guard that the person is still there and, for the operator, that
   nothing renews, and that their free month and sign-ins are as read; their sessions ended and emptied of the provider's
   id; every table of their ledger; [a note per sign-in](./SUBSCRIPTIONS.md#the-free-month) when their free month began;
   their trips to a provider, tags and [subscription rows](./SUBSCRIPTIONS.md#when-the-person-is-removed); their
   sign-ins; their row.
3. Once the person is seen to be gone, the photos: those whose keys were read, and any other the bucket lists under their
   key, such as one saved just before the batch. `photosLeft` says how many may have stayed, or null when the bucket
   could not be listed, and the log says it too. It is not an error.

So a batch that fails leaves the person whole, and the same call again does the whole job. A batch that was committed
while its reply was lost counts as a removal: the photos go, and the answer carries the error as `failure`. The old
address still answers that with an error, and asking again finishes whatever is left. `run` is the caller's so that a
route can pass one that puts the statements inside `changeWithProof`.

What stays: the ended sessions until their year is up, with no person on them; the free-month notes for a year, which
name nobody; who may enter the old address
(`allowed_users` and its groups); backups until they age out; and anything written by a request that had been let in
before the batch and wrote after it, a photo included, since no rule in the database ties an owner's rows to a person:
[the daily check](./BACKUPS.md#what-a-removed-person-left-behind) deletes that. Apple is told that a
sign-in ended only when the person deleted the account themselves.

The size of a ledger is no obstacle. D1 gives a whole batch 30 seconds. On one laptop 50,000 transactions, with the
triggers that keep the totals, went in about one second and 100,000 in two.

### Removing somebody by hand

For removing an account for abuse, and nothing else: never because somebody wrote asking for it
([the operator's rules](./SIGN-IN.md#what-the-operator-may-do-and-what-he-never-does)). Someone who uses the old address
is revoked on its own screen instead, which also ends their access there. `<userId>` is their number, `users.id`:

```bash
cd <your checkout> && npm run auth:remove-user -- <database> <userId> --receipts <bucket>
```

It says who that is, by date and by how much they have saved, and writes nothing (exit 1). Add `--apply` to remove them.
It prints no address. `--receipts` is the bucket that database's photos are in, and is needed when they have any. A bucket
that has none of them is refused, and one that cannot be read stops it, before or after the removal, with the photos'
names kept. One check it cannot make: a staging database that an older `seed:dev`
copied from production names production's own photos, and with production's bucket they would be deleted there.

It refuses (exit 2), each time changing nothing:

- **someone Apple still charges.** Keel cannot cancel that for them, and they could no longer open the app. It lists what
  renews and when. `--even-if-renewing` removes them all the same, and prints what they must be told, for you to send.
- **a ledger carried over from the old address**, which could never be started again, unless `--even-if-carried-over`.
- **the operator**, whatever the flags. It reads who that is from `config/access.json`. Without it, or with an
  address that has no ledger in that database, such as the example's, it refuses every ledger from the old address.
- someone with a photo saved or deleted while it ran. Run it again.
- a number nobody has, such as that of someone already removed.

If photos are left, it says so and exits 2, and the same command again deletes them. It keeps their names in `.tmp/` until
the last one is gone, since nothing else has them by then, so run it again from the same checkout. The list names the
bucket too, and any other bucket is refused: one holding copies under the same names would lose the copies and the list
while the real photos stay. It deletes only the ones it finds, and says how many it did not, which were deleted already. A
list that is damaged, or names somebody else's photos, is refused. If anything else fails, run it again without `--apply` to
see whether they are still there. Only a
[backup](./OPS.md#bringing-a-removed-ledger-back) brings a ledger back, without its photos.
