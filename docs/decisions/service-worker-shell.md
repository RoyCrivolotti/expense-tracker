# Precache the shell, and serve it only when the network fails or says nothing

For an engineer changing the service worker or the build that bundles it. The invariant is in [ARCHITECTURE.md](../ARCHITECTURE.md).

**Context.** The app is a single page behind Cloudflare Access, and it is installed to the home screen. An Access session
ends, and the installed app on iOS has a cookie jar of its own, so a launch has to reach the network for Access to ask for
a sign-in. A worker that answered the launch from a cached shell skipped that, and the app loaded without being able to
reach its API. The app also has to start with no network at all, which needs the shell and the assets it names in the
worker's precache, from the same build.

**Decision.** `index.html` is precached with a revision, with the assets it names. A navigation goes to the network, and the
precached shell answers only when the request fails or has not answered after four seconds (`NAVIGATION_ANSWER_SECONDS`).
A connection that takes a request and never answers is not reported as offline, and a launch on one would otherwise
wait until the browser gives up, a minute or more. Four seconds is longer than a poor phone connection takes to answer a
page, so a network that works is still first. The worker is written from Workbox's pieces (`src/sw/sw.ts`), and
two of Workbox's defaults that answer from the precache first are not used: the route that answers every navigation
with the shell, and the directory index that answers `/` with the precached `index.html`. `/` is the URL the installed
app launches at. An API URL, an Access URL and the app's own requests for its data are left to the browser, and the
worker keeps no response outside its precache.

So is everything under `/.well-known/`, which the server answers for others to read: the list of iPhone apps that may
claim the host's addresses is there ([SIGN-IN-IPHONE.md](../SIGN-IN-IPHONE.md)), since Apple fixes its address. The shell
in its place would say there is none. So are the [public pages](../PUBLIC-PAGES.md), which are files of their own and not
precached either: a copy in the worker would be an old policy, and the shell in their place would say there is none. Both ends of a sign-in are under `/api/`, so they need no rule of their own.

What the app posts to `/api/` does not reach the worker at all in a browser with static routes for workers (Chrome, Edge,
and Safari on iOS 27): `src/sw/straightToNetwork.ts` routes it to the network. Handed to the worker first, a save sent
while its page closes was lost about half the time in Chromium, since the page was gone before the worker had handed it
back. Safari delivered those saves without the route too. A browser with no such routes installs the worker as it did.

**When a new version is looked for.** A browser looks once, a second or two after a page has loaded, and never again while
the page stays open. An app on the Home Screen is suspended and brought back as it was, with no load, so it stayed on the
version it was opened with until it was closed. The app therefore looks when it is brought back
(`src/ui/hooks/lookForNewVersion.ts`), at most once in five minutes, so that a quick switch to another app asks nothing. It
does not look over an open form: a new worker removes the old version's files as it takes over, and the form may still
need one. The reload that follows waits for open forms like any other (`updateReloadHold.ts`), and for an import, an
expense report, rows being picked and an export being read, which are kept nowhere but in the page.

The files of a new version can take many seconds on a slow connection, and a reload always ends on the Dashboard. So once
somebody has pressed something after coming back, the reload waits until they leave the app (`trackUse`). A phone may
suspend the page before that reload has loaded anything, so a page that is still there on the next return asks again. What
is left: in between, the old version's files are gone, and opening Goals or Analytics for the first time brings the new
version at once, on the Dashboard (see [Files that do not load](./files-that-do-not-load.md)).

**A page the worker missed.** A worker takes the pages that are open as it becomes active. One that is still on its way at
that moment is missed: the page a first sign-in comes back to can be, when the worker's files take about as long to arrive
as the sign-in does. Left like that, no part of the app it had not loaded yet opened offline until Keel was opened again. The start
therefore looks, on a page with no worker, whether one is active, and if so loads the page again before the app reads
anything (`src/boot/underWorker.ts`). That is an ordinary opening under the worker, so it mixes no versions, and a sign-in's
hand-over is still in the address for it. It is done once in a tab and never offline. A page that has its worker asks nothing.

**Consequences.**
- A launch with no network opens the app. The access check cannot answer, so the app opens on the saved copy of the data
  for the person it names, read-only, or says the person is offline when there is no copy
  ([Access](../ACCESS.md#with-no-network)).
- The shell and its assets are installed or kept together. An update whose files cannot all be fetched leaves the worker
  that is installed in place.
- A file that is answered with the app's page (what Pages does for one it does not have, as while a deploy is still
  arriving) counts as not fetched (`src/sw/precacheAnswer.ts`). Kept, it would be served in the file's place until the
  next deploy, with a network too.
- A navigation to `/index.html` itself, which Pages redirects to `/`, is answered from the precache.
- A server that answers with an error status is not a failed request: the browser shows what it got.
- A launch whose session has ended, on a connection too slow to answer in four seconds, gets the shell and not the
  sign-in page. The app then opens on the saved copy and says the sign-in has ended, or with no copy shows the screen
  that offers Sign in. Either button makes a navigation of its own that is marked as made to sign in
  (`isSignInNavigation`), and the worker gives that one no time limit: the shell would only open the app on the same
  screen with the same button, for as long as the connection is that slow. It still gets the shell when the network
  fails outright. `check-service-worker.mjs` holds the launch's wait between two and ten seconds, and fails a worker
  that gives a navigation made to sign in any limit.

**Not chosen.**
- The shell first, as a navigation route: the worker would be one the app cannot sign in through, as above.
- The network first, keeping the last page fetched in a runtime cache: the page kept can name assets the installed
  worker does not hold. The worker is written by hand so that the route that keeps nothing can have the wait
  (`workbox-build` takes one only for a strategy that keeps the page).
- A wait in the page alone: the page is not running until the navigation has been answered.
- A shell with an integrity hash: a page that a proxy rewrites on the way would fail every install, and the worker would
  never update.
- A page the worker missed asking to be taken (`clients.claim()` again): Chromium does it, and WebKit never takes that page.
- No shell in the precache, as the worker was: `createHandlerBoundToURL` throws while the worker is evaluated, which the
  browser does not report as a failed install, and the worker answers no navigation.
