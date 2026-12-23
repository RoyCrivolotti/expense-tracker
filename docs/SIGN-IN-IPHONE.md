# Signing in from the iPhone app

For a contributor working on either side of sign-in in the iPhone app, and for the operator who switches it on: how a
sign-in started in the app ends, what the page and the app say to each other, and the one setting it needs. Signing in
itself is in [SIGN-IN.md](./SIGN-IN.md); the app and its channel are in [IOS-APP.md](./IOS-APP.md).

Google refuses to show its sign-in page inside an app's own web view, so the provider's page opens in the system's
sign-in sheet (`ASWebAuthenticationSession`) over it. The sheet shares nothing with the web view. What it brings back is
the same one-time hand-over a browser gets in its address, and the page in the web view redeems it, so the session cookie
is set there and the app never holds the page's secret or the session.

The app's side is `ios/Keel/SignIn/`. It has been run in the simulator only, against the stand-in on this machine: the
https return needs a signed build ([below](#what-a-signed-build-needs)).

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
| `GET /api/auth/ios/return` | Where a sign-in of the app ends. A page with one line, "Go back to the Keel app.", the same for everyone, in the public pages' style (`public/pages/page.css`). It reads nothing of the request and writes nothing |

The file names the apps under `webcredentials` and `applinks`. Apple's page does not say which of the two the sheet goes
by, but iOS 27 does: a build that is not associated is told that an https return "requires Associated Domains using the
`webcredentials` service type". So the app claims that one alone, and `applinks` can leave the file once a signed build has
signed in.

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
| `signIn` with `{ authorizeUrl }` | Opens the address in the sheet and waits for it to close. Only an https address of exactly `accounts.google.com` or `appleid.apple.com` opens, or the local stand-in on a debug build for this machine | `{ outcome: 'returned', handover }`: the `h` of the return, when it is 43 base64url characters |
| | | `{ outcome: 'refused', why }`: the `error` of the return |
| | | `{ outcome: 'cancelled' }`: the person closed the sheet |

Anything else the app could not do is `{ ok: false, error }`, which the page shows as a sign-in that did not work. The page
sets no limit on the answer, since the person may take minutes. The errors are words for whoever is looking into one:

| `error` | Why |
| --- | --- |
| `bad-address` | The address is not one of those above. No sheet opened |
| `busy` | A sign-in, the purchase, or another sheet or question of the app's, is on screen. There are never two sheets, and the one that is up goes on |
| `no-sheet` | iOS did not show the sheet. A build the host does not name ends here: iOS reports it as a cancel with a reason, and the app does not pass it off as one |
| `bad-return` | The sheet came back to an address that is not the return to the letter, with one `h` or one `error` |

With a hand-over, the page keeps it for the next load in this tab, as it does a return whose code did not load
([the sign-in screen](./SIGN-IN-BROWSER.md#the-sign-in-screen)), and loads itself again where the person was. From there
it is the sign-in of a browser: the redeem comes first, and nothing of whoever was signed in before goes on under the new
session. Without one, the person stays on the screen with the line that says why.

## What the app holds to

- Both addresses, the one to open and the one that came back, are compared as they are written and not as a parser reads
  them, so a port, a user name, capitals, a dot after the host or a letter that only looks like another is refused. Only
  a fragment is left out of the return: a browser carries one over from the provider's page.
- A return is taken from the app's own sheet and from nowhere else. The app takes no addresses from outside, so a link to
  the return address does nothing in it.
- The app sees the hand-over and passes it on. It never has the page's secret or the session, runs no script in the page,
  and writes neither address to a log or to disk.
- While the sheet is up the page can go nowhere else: a request to leave Keel is dropped.
- A page that goes while its sheet is up, because it loaded again or iOS stopped its process, takes the sheet with it.
  Nobody is left to finish that sign-in.

## What a signed build needs

Nothing here can be tried in the simulator. Steps 1 to 3 are for whoever holds the Apple developer account, the rest
for the operator.

1. In the developer account, under Identifiers, the app's identifier needs the capability **Associated Domains**.
2. In `ios/Local.xcconfig`, which git ignores, beside the team's lines ([IOS-APP.md](./IOS-APP.md#settings)): the https
   address of the host, the app's own identifier in `KEEL_BUNDLE_ID` (the tracked one is a stand-in), and
   `CODE_SIGN_ENTITLEMENTS = Keel.entitlements`. That file claims `webcredentials:` for
   `KEEL_HOST` and names no team. A Release build also needs the real plans in `KEEL_PRODUCT_IDS`, and stops without
   any of them. The server has to know the same plans ([the purchase](./IOS-PURCHASE.md#what-a-signed-build-needs)).
3. Read the app id off the signed build: `codesign -d --entitlements - <path to Keel.app>`, the value of
   `application-identifier`.
4. The host's own sign-in has to work in a browser first: the host in `SESSION_HOSTS`, the settings of Google and Apple,
   and the host's two callback addresses registered with them ([SIGN-IN.md](./SIGN-IN.md#the-provider-settings)).
5. Set `IOS_APP_IDS` to the app id on the Pages project and deploy. Cloudflare Access must not cover the host: Apple reads
   the file with no credentials.
6. `curl -si https://<host>/.well-known/apple-app-site-association` must answer 200 with the app id in it. Apple keeps a
   copy of its own and phones ask that one, at `https://app-site-association.cdn-apple.com/a/v1/<host>`; it can be behind.
   Then install the app: iOS reads the file when an app is installed or updated.

What to look at on the phone:

- A sign-in with Google and one with Apple end in Keel, signed in. It shows that the https return works at all, that the
  `h` is in the address the app gets, and that Google shows its page in this sheet.
- Apple's page in the sheet: whether it offers Face ID, or asks for a password.
- Quit the app and open it again: still signed in. The same after restarting the phone, and after a week.
- Cancel at the question, in the sheet, and at the provider: "Sign-in was cancelled."
- A link to `https://<host>/api/auth/ios/return?h=<43 letters>` tapped in Notes: it must not sign anyone in, nor end a
  sign-in whose sheet is open.

## Trying it

`SIGN_IN=1 npm run serve:demo-build` ([IOS-APP.md](./IOS-APP.md)) has the routes, an invented app id and a page that
stands in for Google and Apple, and ends at the development scheme, `keel-dev`. The scheme and the stand-in's address are
in debug builds only, and work only when the app's address is this machine. iOS 27 logs that it will stop opening http
pages in this sheet, and the stand-in is one, so this can end with a later iOS.

The UI tests (`ios/KeelUITests/SignInSheetTests.swift`) go through it all: each provider, a relaunch, signing in again over
a saved copy, a cancel at the question, in the sheet and at the provider, and an address from outside.
