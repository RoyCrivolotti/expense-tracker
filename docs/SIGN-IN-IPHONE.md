# Signing in from the iPhone app

For a contributor working on either side of sign-in in the iPhone app, and for the operator who switches it on: how a
sign-in started in the app ends, what the page and the app say to each other, and the one setting it needs. Signing in
itself is in [SIGN-IN.md](./SIGN-IN.md); the app and its channel are in [IOS-APP.md](./IOS-APP.md).

Google refuses to show its sign-in page inside an app's own web view, so the provider's page opens in the system's
sign-in sheet (`ASWebAuthenticationSession`) over it. The sheet shares nothing with the web view. What it brings back is
the same one-time hand-over a browser gets in its address, and the page in the web view redeems it, so the session cookie
is set there and the app never holds the page's secret or the session.

**The app's half is not built yet.** Its channel answers `hello` and knows no `signIn`.

## Setting it up

`IOS_APP_IDS` is a plain Pages variable: the app ids that may take a sign-in, comma-separated, each
`<team id>.<bundle id>`. They are public by design, since Apple's servers read them from the host, but they are
deployment values: none is in this repo. An entry that is not an app id, a wildcard among them, is left out, and the log
says how many were.

Unset, empty or with no app id in it, nothing of this exists: a start with `surface: 'ios'` is a 503, and both addresses
below are a 404. They are a 404 too on any host that is not in `SESSION_HOSTS`. The other ways to sign in do not depend
on it.

| Address | What it does |
| --- | --- |
| `GET /.well-known/apple-app-site-association` | JSON that names the apps in `IOS_APP_IDS` and the one path they may claim, kept by caches for an hour. Apple fixes the address and reads it with no credentials. It is outside `/api/`, so its function checks the host itself |
| `GET /api/auth/ios/return` | Where a sign-in of the app ends. A page with one line, "Go back to the Keel app.", the same for everyone. It reads nothing of the request and writes nothing |

The file names the apps under `webcredentials` and `applinks`. Apple's page does not say which of the two the sheet goes
by, and only a signed build on a phone can show it.

## How a trip ends

The callback reads from the trip's row, never from the request, that the iPhone app started it, and answers a 303 to:

- `https://<the same host>/api/auth/ios/return?h=<hand-over>`, or
- `https://<the same host>/api/auth/ios/return?error=<why>`, with the words a browser gets in `#sign-in-error=`.

The app opens the sheet with that host and path as its https callback, so the sheet closes there and hands the app the
address. **It is never an address of the app's own scheme on a deployed host.** Any app can register a scheme. Someone
could start a sign-in, send its Google address to another person, and have an app of their own collect the hand-over,
which only they hold the secret for. An https address can be claimed only by an app the host names. If no app takes it,
as when that other person signs in in Safari, the page above is all there is, and the hand-over is no use to anyone
there. Cloudflare's request log may then hold it; it is dead after two minutes, or after one use.

On `localhost`, `127.0.0.1` and `[::1]` no app can be associated with the host, so there, and nowhere else, the return is
`keel-dev:/signed-in?h=…` or `?error=…`.

An answer that names no trip (more than ten minutes old, or used already) says nothing of where it was started, so it
goes to the page at `/`, inside the sheet. The person closes the sheet, which is a cancel.

## The page and the app

The page's side is `src/native/keelChannel.ts`. It is in the app when the `keel` handler is there and `hello` answers
`{ ok: true, version: 1 }` within a second. Only no handler means a browser. With a handler that answers late, wrongly or
with another version, a button starts nothing and says that the sign-in did not work: the app's web view opens no other
site, so going on as in a browser would leave the person waiting. A new version of the channel therefore has to go on
answering pages that speak the old one. Nothing goes by what the browser says it is. Otherwise a button starts the trip
with `surface: 'ios'` and sends one message:

| op | The app does | Answers, beside `ok: true` |
| --- | --- | --- |
| `signIn` with `{ authorizeUrl }` | Opens the address in the sheet and waits for it to close. It must accept only an https address of exactly `accounts.google.com` or `appleid.apple.com`, or the local stand-in on a build for this machine | `{ outcome: 'returned', handover }`: the `h` of the return, when it is 43 base64url characters |
| | | `{ outcome: 'refused', why }`: the `error` of the return |
| | | `{ outcome: 'cancelled' }`: the person closed the sheet |

Anything else the app could not do is `{ ok: false, error }`, which the page shows as a sign-in that did not work. The page
sets no limit on the answer, since the person may take minutes.

With a hand-over, the page keeps it for the next load in this tab, as it does a return whose code did not load
([the sign-in screen](./SIGN-IN-BROWSER.md#the-sign-in-screen)), and loads itself again where the person was. From there
it is the sign-in of a browser: the redeem comes first, and nothing of whoever was signed in before goes on under the new
session. Without one, the person stays on the screen with the line that says why.

## Trying it

`SIGN_IN=1 npm run serve:demo-build` ([IOS-APP.md](./IOS-APP.md)) has the routes, an invented app id and a page that
stands in for Google and Apple, and ends at the development scheme. The https return cannot be tried without a signed
build and a host that serves the association file.
