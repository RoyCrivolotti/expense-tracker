# What the browser keeps, on a host of the app's own sign-in

For an engineer changing the access gate or anything the browser keeps for a person. What the server answers, and when, is
in [SIGN-IN.md](./SIGN-IN.md); how the same gate behaves at the old address is in
[ACCESS.md](./ACCESS.md#with-no-network). The tests are `AccessGate.*.test.tsx` and `npm run verify:offline-start`.

`readStatus` (`src/data/accessApi.ts`) is the one reader of the status answer. An answer with no `via` is the old
address's: the account is the address in it, and the person may write. With `via: "session"`, the person may write only
when `entitlement.entitled` is `true`. `account` keys what the browser keeps; `email` is only shown.

| The server says | The page |
| --- | --- |
| 401 `Keel-Session` to the status, or to a read of the ledger | keeps the saved copy and opens it read-only, with the notice that the sign-in has ended |
| 401 `Keel-Session-Ended`, to any request | closes the app at once and drops every saved copy, the icon's number and the per-person settings. At the old address, which never sends it, it is an ordinary 401 |
| Any other 401, or a 403, to the status or a read of the ledger | refused: drops the saved copies, as at the old address |
| 402 to any request | read-only where it is, with one line that says so. The copy stays and nothing is reloaded |
| 409, 503, or no answer | nothing happens to the copy |
| The status, for another `account` than the copy names | that copy is removed, and from then on never shown. Before the server has answered it can be: see [below](#what-signing-in-has-to-do) |

A marked 401 to anything else, a write included, fails that request and changes nothing around it, so what was typed in
a form stays. A refresh on a session host asks for the status before it reads the ledger, which is also how an account
that may write again gets its editing back.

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
  request goes through). It leaves the icon's number alone too.

## What signing in has to do

The note changes only when a status answer names someone. Between a successful `POST /api/auth/redeem` and that answer
the cookie is the new person's and the note still the last one's. If the answer is slow, or the network goes, the last
person's copy would open for the new one, and a tab of theirs would go on sending under the new cookie. **So the page
that redeems must write the empty note (`noteAccountHere('')`) as soon as the redeem has worked, before anything asks
for the status.** Every other tab then closes, and no copy opens until the server has said whose it is.
