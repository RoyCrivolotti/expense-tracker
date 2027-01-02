# What the browser keeps, on a host of the app's own sign-in

For an engineer changing the access gate or anything the browser keeps for a person. What the server answers, and when, is
in [SIGN-IN.md](./SIGN-IN.md); how the same gate behaves at the old address is in
[ACCESS.md](./ACCESS.md#with-no-network). The tests are `AccessGate.*.test.tsx` and `npm run verify:offline-start`.

`readStatus` (`src/data/accessApi.ts`) is the one reader of the status answer. An answer with no `via` is the old
address's: the account is the address in it, and the person may write. With `via: "session"`, the person may write only
when `entitlement.entitled` is `true`. `account` keys what the browser keeps; `email` is only shown.

| The server says | The page |
| --- | --- |
| 401 `Keel-Session` to the status, or to a read of the ledger | keeps the saved copy and opens it read-only, with the notice that the sign-in has ended. Not when this browser had asked to sign out or to delete the account: [see below](#when-nobody-heard-the-answer) |
| 401 `Keel-Session-Ended`, to any request | closes the app at once and drops every saved copy, the icon's number and the per-person settings, but not the [note of an import that stopped](./BEHAVIOR.md#csv-import-format), which says nothing of the rows. A browser that has lost its note of the account only drops the copies, when it was the status that said so, and gets the sign-in screen. The old address never sends it |
| Any other 401, or a 403, to the status or a read of the ledger | refused: drops the saved copies, as at the old address |
| The status, with `isNew` | shows [the screen that starts a ledger](./SIGN-IN-NEW-LEDGER.md) and nothing of the app |
| 402 to any request | read-only where it is, and asks the status again, whose `entitlement` says why ([what the page says](./SUBSCRIPTION-PAGE.md)). An open form stays with what is typed, and says it was not saved. The copy stays and nothing is reloaded |
| 409, 503, or no answer | nothing happens to the copy |
| The status, for another `account` than the copy names | that copy is removed, and from then on never shown. Before the server has answered it can be: see [below](#what-signing-in-has-to-do) |

A marked 401 to anything else, a write included, fails that request and changes nothing around it, so what was typed in
a form stays. For a write the app says so over the form, with the way to sign in again, until the server names someone
or takes a write. A refresh on a session host asks for the status before it reads the ledger, which is also how an
account that may write again gets its editing back.

## Who is signed in, across tabs

All tabs of a browser share the session, so the page writes the account it was told of in `localStorage`
(`keel:account`, `src/data/accountHere.ts`; empty once the session was ended, and never there at the old address).
Another tab that finds an account there that is not its own asks the server who is signed in, and one that finds it
empty closes first. No copy is opened or saved for an account that is not the one there.

A tab can have asked as one person and be answered once another has signed in. So every request remembers the account
that was there when it was sent, and:

- **An answer to "who is signed in"** that comes after that has changed is not believed, unless it names the account
  there now: the server is asked again. Once told of the change, a tab asks at once and waits for no older answer.
- **An ended session** counts only while the session is the one the request was sent on, so the last person's answer
  takes nothing of the next one's. What is dropped is checked again when the code that drops it has loaded.
- **A page opens for one account.** When it hears of another it shows nothing and loads again, which ends whatever it
  had under way: a long import, a decision waiting out its undo, a toast.
- **Until it has heard, it sends nothing.** A page whose account is not the one written down refuses its own requests,
  reads and writes, apart from asking who is signed in and signing in (`send` in `src/data/apiClient.ts`, which every
  request goes through). Signing out is refused too: it would end the other person's session. It leaves the icon's
  number alone as well.
- **The same person signing in again** does not change the account, so a sign-in that worked also writes its time
  (`keel:signed-in`). A tab on the saved copy, or with a change that could not be saved, then asks who is signed in and
  goes on where it is: a half-typed form stays, and the same press on Save works.
- **What an app said goes with it.** Its toasts are shown outside the gate, so they are taken down when the person
  changes or signs out, and what a late request still has to say is not shown (`ToastsOf`).

## Seven days on a computer

Somebody else may use a computer next, so a session that began on one ends after 7 days without use, and the saved copy
goes with it. On a phone, a tablet and in an app on a Home Screen both last 60 days as before. The status answer says
which it is (`idleDays`), and the page goes by that and not by its own guess.

On a computer the page keeps the time of the last use (`keel:last-used`, `src/data/unusedDays.ts`). These are uses:

- **an answer of the server's that names the person.** While the app is used the server is asked again about once an
  hour, so that its count and the page's agree;
- **the app on the screen with no answer from the server**, as long as the 7 days have not passed. So a week of opening
  it daily with no network keeps the copy.

Opening it while the server says that the session is over is not one. Nor is anything the page does by itself with
nobody there: the server counts only the question of who is signed in ([SIGN-IN.md](./SIGN-IN.md#sessions)), and the
page adds `?unattended` to it, and leaves its own note alone, when nobody has used the app for an hour and it loads
itself again for a new version, or the network comes back. The first touch after that asks as a use.

Once 7 days have passed:

| | The page |
| --- | --- |
| No network, or no answer | hides the copy, says so on the sign-in screen, and removes nothing |
| The session is over (`Keel-Session`) | removes the copy, also one this version cannot open or that has another person's beside it, and says that the person was signed out |
| The session is live after all | opens the app, and the 7 days start again |

- **The device's clock can only hide a copy, never remove one.** Removing waits for the server, and looks again at whose
  copy it is and when it was last used, since another tab can have signed someone in meanwhile. A clock that was ahead
  when the app was last used is put right by the next use. One that is set back shows the copy for longer, which nothing
  on the page can prevent.
- **A tab left open closes** when it is next looked at or touched, or by itself an hour after the 7 days, when the
  server's own limit should have passed too. It asks with `?unattended`, so when the clocks differ and the session is
  live still, it stays as it is and is asked of again every 10 minutes.
- **With a form or unsaved edits open the server is asked first**, for at most 4 seconds, and nothing closes if it says
  that the session is live. After any other answer, an error included, or none, the form goes too: touching it would
  have been a use, so nobody has for 7 days. Only a clock that jumps a week ahead can make that wrong.
- **The copy itself says that its days count**, so a browser that has lost the note goes by when the copy was saved.

Nothing of this runs at the old address, where the note is neither read nor written.

## What the browser itself keeps

A browser may keep the server's answers for itself, beside what the app saves. The app cannot see or remove them, and
they can be read with the developer tools after the session has ended and with no network. So every answer to a session
on a computer says `private, no-store`, whatever its route says otherwise (`withNothingKept`, in
`functions/api/_middleware.ts`), and the browser has nothing of the person's to give the next one.

Two things cost more there for it. The app reads the parts of the ledger it opens with in full each time it is loaded,
where a phone is told in a few bytes that they have not changed, and a receipt is fetched each time it is opened, so
with no network it cannot be. On a phone, a tablet and in an app both are kept, and stay after signing out, as at the
old address.

`Clear-Site-Data: "cache"`, which tells a browser to drop what it kept, does not do instead: it comes with an answer, so
a computer that is offline when the 7 days are up keeps everything; Chromium holds the answer back until it has gone
through its whole cache, seconds when that is full; and WebKit has been seen to keep the answers all the same.

## What signing in has to do

The note changes only when a status answer names someone, or a sign-in. Between a successful `POST /api/auth/redeem`
and the status the cookie is already the new person's. If the note still named the last person and the status were
slow, or the network went, the last person's copy would open for the new one, and a tab of theirs would go on sending
under the new cookie. **So the page that redeems writes the account the redeem answered with, as soon as it has worked
and before anything asks for the status** (`finishTrip` in `src/ui/access/signInFlow.ts`). Every other tab then asks
again, and no copy but the new person's opens. An answer with no account writes the empty note instead, and so does a
redeem whose answer was lost, since the session may have been made: every other tab closes, and nothing opens until the
server has said whose it is.

The cookie can change before the page has read the answer, and the page can be gone by then (loaded again, or ended by
the phone). So it writes `keel:signing-in` before it sends the redeem, with the account noted at the time. While that is
there and the note has not changed, no copy is opened or saved in any tab and an open app sends nothing. It is removed
when the redeem has ended, or by the server's next word on who is signed in: at once in the tab that left it, and in
any other after the 10 seconds a redeem may take. Every tab asks for that word by itself once it counts
(`useAskWhenSignInLeft`), so a sign-in whose tab was closed still lets the person in. An answer that comes sooner opens
nothing and is asked for again. A form that is open meanwhile stays, even when nobody turns out to be signed in.

A tab that was still opening then has reads that were not sent. Its start waits for that word and reads the ledger again
when it names the same person (`LedgerStart.ledger`), so two tabs that sign in at the same moment both open. It asks four
times at most, with a longer pause before each, and then says the person is not signed in.

**The redeem also names the push devices this browser remembers** (`pushDevicesHere`), so their notifications go on in the
new session. The cookie cannot say it: Safari gives the app it adds to the Dock a copy of its cookies, and the server
would take the Dock app's device for Safari's. All that the browser remembers are sent, whoever's, since nobody knows yet
who is signing in, and the server takes up only those of the person it signs in. An empty list says that this browser has
none. When it holds a subscription it does not remember, or will not say, nothing is sent and the server goes by the
cookie.

## The sign-in screen

A host of the app's own sign-in shows it when the status says no session is live (`Keel-Session`) and there is no copy
to open, or when a session was ended (`Keel-Session-Ended`). Its one line says why the person is there: the word of
why from the ended answer, kept as `keel:ended-why` so the tabs that close with it say the same, or that the sign-in ran
out when the note still names an account, after [7 days on a computer](#seven-days-on-a-computer) with a line of its own. What went wrong with a sign-in comes before that, until the server has named
someone. The buttons are only those `GET /api/auth/ways` offers, or both when it has not said within 4 seconds.

A button makes a secret of 32 random bytes and sends the start only its SHA-256, with the `surface` the page takes
itself to be on: a phone or tablet, or a computer (`surfaceHere`, whose comment has the rule). The server keeps it with
the trip and the session, and nothing the page sends later changes it. The secret,
the provider, the time and the path the person was at are kept for this tab in `sessionStorage` (`keel:sign-in`) and in
a list in `localStorage` (`keel:sign-in-trips`), for an installed app that comes back in a new tab. A trip is used
once; after ten minutes its secret is removed, and what is left only says that it took too long.

The server sends the person back to `/#signed-in=<hand-over>` or `/#sign-in-error=<why>`. The first thing the page does
is take that off the address with `replaceState`, so it is in neither the history nor anything sent. A return for which
this browser started no trip is ignored and sends nothing. Otherwise the gate shows the Keel mark until the redeem has
answered, and only then asks who is signed in. If the code that finishes the trip does
not load, the page says that Keel cannot be reached and asks nobody who is signed in. The return is kept for this tab
(`keel:sign-in-return`) until the page is loaded again, which finishes the sign-in, or drops it if the account written
down has changed since. The iPhone app's sign-in sheet ends the same way, over a page that never left
([SIGN-IN-IPHONE.md](./SIGN-IN-IPHONE.md#the-page-and-the-app)). The start and the redeem are each given 10 seconds (`SIGN_IN_ANSWER_MS`);
the request is then ended, and what it says later is not looked at. The provider of the last sign-in that worked and has a
ledger is kept (`keel:last-provider`) for the line under the buttons ([why](./SIGN-IN-NEW-LEDGER.md#the-page)).

## Signing in again, and signing out

**Over a saved copy**, the notice's button opens the screen's own buttons and lines in a sheet (`SignInAgainSheet`), and
the copy stays open under it. The same sheet opens from the notice that a change was not saved, and warns when a form is
open, since going to the provider unloads the page. A sign-in that came back with a problem opens it by itself when there
is a copy to open. The buttons are off until the sheet stands still: each opens its own account, and a press while they
move could land on the other.

**The sheet is fetched as soon as the app is open**, its logos included, and not when it is first asked for. When a session
ends, a release can have replaced the files of a tab left open, or the network can be gone.

Where no service worker is installed yet, one thing can undo that. If any of the three scripts inside the sheet,
`SignInPanel`, `signInFlow` or the shared `Notice`, fails in that first fetch, the browser remembers the failure for as
long as the page is open, and the sheet cannot open until the page is loaded again. The sheet's own file, its styles and its logos are asked for again.

**Signing out** (Settings, Account) first sends what still waits out its Undo, then asks the server. Only once that has
answered does the page drop what it keeps and show the sign-in screen; on a failure it says so and nothing changes. The
browser's push subscription goes too, since the server cannot be asked to forget it once a session has run out. Such a
session counts as signed out here, but it cannot end the person's others, so "Sign out everywhere" then goes to the
saved copy with its notice instead. With no network both are off. Every other device hears
`Keel-Session-Ended` the next time it reaches the server, and drops its copy then.

### When nobody heard the answer

The server's answer to a sign-out or a deletion takes the session's cookie with it, and the tab can be gone before the
page has read it: closed, loaded again, or ended by the phone. The next start then has no cookie, so the server can only
say `Keel-Session`, as of a session that ran out, and that opens the saved copy. So the page writes `keel:leaving`
before it sends the request: when, the account, and which of the two it was (`src/data/noteLeaving.ts` writes it,
`src/data/leaving.ts` reads it). The request is sent with `keepalive`, so the browser finishes it when the tab is closed on
it. While the note is there:

- **no copy of that account is opened**, with a network or without. It is not removed either, since with no word from the
  server nothing may have been ended;
- **`Keel-Session` to the status counts as `Keel-Session-Ended`**: everything goes, and the sign-in screen says that the
  person is signed out, or that the account was deleted. After a day it says only the first, since the session may have
  run out by then and nothing have been deleted.

Another window may be open on the ledger still. When it asks to leave too, the server answers that nobody is signed in, and
it drops everything as well, without saying that anything was ended elsewhere or deleted. The same goes for a session that
had run out by itself: whoever presses one of the three does not want the ledger left on the device.

The note goes with everything else, when someone signs in, and when the status names
the person a minute or more after it was written. When the server refuses the request, what was there before is put back:
nothing, or the note of a window that was closed. Any sooner the server may still be at it. So a sign-out that failed for
want of a network, which the page says, also keeps the copy shut until the server has next been reached.

`localStorage` is not enough for it by itself:

- **Chromium writes it to the disk up to a minute late**, and a browser that is killed before then forgets it. So the note
  is kept beside the copy as well, in the IndexedDB store, in a transaction the browser says is on the disk. A start that
  finds only that one opens no copy, and writes the first one again for the next answer of the server. It goes
  when the first is settled, or with rows the server sends a minute or more after it, which are then saved.
- **The browser may refuse it**, its storage for the site being full or blocked. Then the request waits until the copy has
  been removed, 2 seconds at most, so that there is none left to open. When the server then refuses, the copy comes back
  with the next read of the ledger.
