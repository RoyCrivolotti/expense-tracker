# The iPhone app

For a contributor building or changing the iPhone app in `ios/`. It is a small native app with one full-screen web view
that shows Keel from its address. Keel itself, its pages and its data, stays the web app: a web deploy reaches the
iPhone app the next time it opens, with no new App Store release.

It is written in Swift with UIKit and WebKit and uses no third-party code. It has been built and run only in the iOS
simulator, unsigned. Nothing in the repository says which developer account publishes it.

## Building and running it in the simulator

You need a Mac with Xcode 27 and an iOS 27 simulator; the app needs iOS 27 or later, the only version it has been run
on. No Apple developer account: a simulator build is signed by Xcode on the Mac, with no team.

1. Serve Keel on this Mac, signed in and with demo data:

   ```bash
   npm ci && npm run build && npm run serve:demo-build
   ```

   It answers at `http://localhost:8790`, the app's default address. It is the production build, so the service worker,
   the saved copy and the offline start are all there; `npm run dev` has none of them. With `SIGN_IN=1` nobody is signed
   in, and a page stands in for Apple and Google in the system's sign-in sheet.

2. Open `ios/Keel.xcodeproj` in Xcode, pick an iPhone simulator and press Run. From a terminal instead:

   ```bash
   xcodebuild -project ios/Keel.xcodeproj -scheme Keel -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath ios/build build
   ```

   then install `ios/build/Build/Products/Debug-iphonesimulator/Keel.app` with `xcrun simctl install booted <path>` and
   start it with `xcrun simctl launch booted app.nulldev.keel`.

3. The tests: the unit tests, and the UI tests, which tap through the purchase screen and the sign-in. Those of the
   sign-in are skipped unless step 1 is running with `SIGN_IN=1`:

   ```bash
   xcodebuild -project ios/Keel.xcodeproj -scheme Keel -destination 'platform=iOS Simulator,name=iPhone 17' -collect-test-diagnostics never test
   ```

   Without `-collect-test-diagnostics never`, a run with a failing test prints its results and then waits up to ten
   minutes while Xcode collects the simulator's diagnostics (`simctl diagnose`), which looks like a hang. Add
   `-only-testing:KeelTests` to leave the UI tests out, and `-resultBundlePath <path>` to keep the pictures of the
   purchase screen they take, which `xcrun xcresulttool export attachments` writes out.

   Xcode's local store cannot be set up for an app the simulator has never run, and the app's first process then stays
   with Apple's sandbox. The UI tests set it up again when that happens, and the scheme runs them first, so a full run
   passes on a simulator just made. The unit tests run inside one process and cannot: alone on such a simulator, those of
   the purchase fail once, with a message that says to run them again.

4. To try the purchase by hand, run from Xcode with the launch argument `-StoreBench` (Product, Scheme, Edit Scheme,
   Arguments). A debug build then starts on a plain panel that opens the purchase screen, shows what came of it and lists
   the transactions still waiting, since no page can open it yet. The scheme's Run uses `ios/Keel.storekit`, Xcode's own
   local store, so nothing is charged and no Apple account is asked for. Started outside Xcode, with `simctl launch`,
   the app may ask Apple's sandbox instead, which knows no such plans, and the panel says `unavailable`.

   Xcode's local store is not Apple in three ways seen here: it lists a failed renewal and a stopped purchase as if they
   had gone through, a transaction acknowledged a moment before the app is killed can be listed once more, and a plan
   with no free month counts as not eligible. The app relies on none of them, since the server asks Apple itself.

To try losing the network, `curl localhost:8791/down` makes every connection to the local Keel fail and
`curl localhost:8791/up` brings it back. The simulator uses the Mac's network, so this stands in for airplane mode.

## Settings

`ios/Keel.xcconfig` holds everything that changes between builds: the name on the Home Screen, the bundle identifier,
the version, and the address the app shows. The address is in three parts (`KEEL_SCHEME`, `KEEL_HOST`, `KEEL_PORT`)
because the app's list of its own domains needs the host alone. To show another Keel, such as a staging address, put
the parts that differ in `ios/Local.xcconfig`:

```
KEEL_SCHEME = https
KEEL_HOST = keel.example.com
KEEL_PORT =
```

or pass them to `xcodebuild` (`KEEL_HOST=keel.example.com`). A build stops with a plain message if the parts cannot
make an address. A build for a phone needs a signing team, which goes in the same local file and never in a tracked
one. So does the claim on the host that a sign-in comes back to ([what it needs](./SIGN-IN-IPHONE.md#what-a-signed-build-needs)):

```
CODE_SIGN_STYLE = Automatic
CODE_SIGN_IDENTITY = Apple Development
DEVELOPMENT_TEAM = <your team id>
CODE_SIGN_ENTITLEMENTS = Keel.entitlements
```

`KEEL_PRODUCT_IDS` names the plans the app sells, in the order it shows them. The tracked ones are invented and exist
only in `ios/Keel.storekit`; a build for the App Store sets its own in `ios/Local.xcconfig`, and they must match the
server's `APPLE_PRODUCT_IDS`. A Release build stops if they are still the invented ones, or if its address is not
`https` on the usual port.

## What the app does itself

- **Starts the scene.** iOS 27 stops an app built with its SDK at launch unless it declares a scene (`SceneDelegate`,
  named in `ios/Info.plist`).
- **Turns on the service worker.** WebKit runs a service worker in an app's web view only when the web view is limited to
  the app's own domains: `limitsNavigationsToAppBoundDomains` on the web view and the host in `WKAppBoundDomains` in
  `Info.plist`. Without it there is no saved copy and no offline start, and a launch with no network is a blank page.
  Apple does not document service workers in an app's web view, so this is the part most likely to behave differently
  on a phone, or in a later iOS.
- **Sends addresses where they belong.** One function, `Routing.route` in `ios/Keel/Routing.swift`, decides for every
  address the web view is asked to open:

  | The request | Where it goes |
  | --- | --- |
  | Keel's own address, in place | Stays in the app |
  | A blank page (`about:blank`) in place of Keel | Refused |
  | A new window of Keel's own address | Loads in place if the answer, after any redirect, is a page; a file, such as a PDF receipt, is downloaded and shared |
  | Another site, in place or in a new window, `download` link or not | Safari (or the app that claims its address), as `Leaving` below decides |
  | Another site in a frame inside Keel's page | Refused: it never runs inside the app |
  | A `download` link to Keel's own address, or a `blob:` or `data:` address the page built | Downloaded and shared |
  | A response marked `Content-Disposition: attachment`, or one the web view cannot show | Downloaded and shared |
  | `mailto:`, `tel:`, `maps:`, `shortcuts:` or any other app's address, clicked, loaded, submitted or redirected to | Refused: never opened |

  Keel's web app links to no other app, and WebKit reports a script's `a.click()` exactly as it reports a person's
  tap, so the app cannot tell them apart from the request. It refuses them all.

  The system's own ways to act on a link or on text are closed, since they act without passing through the routing:
  a long press shows no menu or preview (they offer Email, Message, Call and Open Link), selected text offers Copy and
  Copy Link with Highlight but not Look Up, Translate, Search Web or Share, nothing is dragged out of the page, and no
  text is turned into phone, address or date links. A page can still put up the system's share sheet from a tap
  (`navigator.share`), which Keel uses for receipts; it leaves nothing until the person picks an action.

  **Printing.** A web view in an app ignores `window.print()`, which the expense report's "Print or save as PDF"
  calls. The app replaces `window.print` in Keel's page with a message to itself and answers it with the system's print
  sheet for the page, laid out by the page's own print styles; the sheet's Share button saves a PDF. It answers only
  Keel's own address in the main frame, and only within a second of a touch, so a frame, another site or a script that
  calls it in a loop gets nothing (`Printing` in `ios/Keel/Printing.swift`).

  **Leaving the app** (`Leaving` in `ios/Keel/Leaving.swift`) has three answers, and the proof of a person's touch is the
  app's own record of the last time a finger left the screen, not anything the page reports:

  - Within a second of a touch, Safari opens at once.
  - With no touch that recent, the app asks "Leave Keel?" first, naming the site; if another sheet or question is
    already on screen, the request is dropped. A script that waits for any touch and then navigates still counts as a
    touch: the app cannot see what the touch was meant for.
  - After the person answers Stay, a request with no touch behind it is dropped for 30 seconds, and every request after
    that is asked about, touch or not, until the app is next opened. A page that asks in a loop cannot wear the person
    down or catch their next touch, and the person's own tap on a link still gets the question.
  - While the sign-in sheet is up, a request is dropped.
  - Before Keel has drawn (its address redirected to another site at launch), nothing leaves by itself. The app
    shows "Another page wants to open first" with Try again and a button that opens that page in Safari, so coming
    back to the app tries Keel again and never throws the person out a second time.

  A file the page hands out, by a tap or by its own script, raises the share sheet: nothing leaves the phone until the
  person picks an action there.

  A web view on its own does nothing for a new window, leaves a person stranded on another site with no way back,
  and replaces Keel with the CSV when it shows an export. Every file is handed to the share sheet (Save to Files, Mail,
  Print and so on) with Keel left on screen underneath and a small spinner while it arrives; a second file waits for
  the first sheet to close. A file the page did not name (a receipt not uploaded yet) is called "Keel" with its type's
  extension, since a web view only sees the photo's data, not its name, and a name longer than 200 bytes (an expense
  report's title has no limit) loses the end of its stem and keeps its extension, if that is a real one of up to 16
  bytes; a longer one is cut with the rest. The work is the same however long a name the page sends. Files left by a
  sheet the app was closed under are deleted at the next launch.
- **Answers only Keel.** The app's own check that Keel has drawn runs in a script world of its own
  (`WKContentWorld`), so the page's scripts and its frames cannot see its handler at all. A handler the page itself must
  reach, like printing's, has to live in the page's world, where every frame can see it and post to it, since WebKit
  cannot add a handler to one frame only; it answers only what `Routing.acceptsMessage` accepts, Keel's own address in
  the main frame.
- **Talks to the page through one channel.** A message handler named `keel`, in the page's world, with a reply
  (`Channel` in `ios/Keel/Channel.swift`). The page posts `{ op, … }` and gets a promise of `{ ok: true, … }` or
  `{ ok: false, error }`; it never rejects. Nothing reaches an op, and the app does not even read the message, unless
  `Routing.acceptsMessage` accepts it: another origin gets `refused`, and so does a frame that posts through its own
  `window.webkit`. An op the app does not know gets `unknown-op`. The ops:

  | op | The app does | Answers |
  | --- | --- | --- |
  | `hello` | nothing | `{ ok: true, version: 1 }` |
  | `signIn` | opens Apple's or Google's page in the system's sign-in sheet | [how it ended](./SIGN-IN-IPHONE.md#the-page-and-the-app) |

  The page is inside the app when `window.webkit.messageHandlers.keel` exists, and uses it when `hello` answers. What
  WebKit does here, seen in the iOS 27 simulator: a handler's error string rejects the page's promise with an `Error`
  carrying that string, which is why the channel answers refusals as values; WebKit reports the frame whose
  `window.webkit` was used, not the frame whose script called it, so a frame of Keel's own origin is refused through its
  own handler but answered through `parent.webkit`, as the main frame. Keel's origin is therefore the real boundary:
  anything served there could run script in the page anyway, and an op that such script must not drive needs its own
  guard (a recent touch, or a system sheet the person confirms). A frame of another origin, or a sandboxed one without
  `allow-same-origin`, cannot reach its parent's handler; another port or scheme of the same host loads and reaches the
  handler, so the origin test stops it; and a web view limited to the app's own domains will not load another host at
  all.
- **Draws Keel's opening before the page can.** The launch screen, a native copy of it under the web view, and the web
  app's own opening screen show the mark at the same place on the same background, in light and dark, so there is no
  jump or flash between them. The web view stays invisible until the page has drawn, because the page paints its plain
  background a frame before its opening. The sizes are in `BrandMarkView` and `LaunchScreen.storyboard` and copy
  `OpeningScreen.module.css`; change them together.
- **Says when Keel cannot be reached.** On a first launch with no network there is no saved copy yet, and the web view
  would show a blank page. "Drawn" means Keel's own page put something on screen, reported by the app's check: a page
  that loads but whose scripts never arrive has not drawn. Until Keel has drawn, any failed load (no network, a
  certificate the phone does not trust, as a hotel or airport network gives before its sign-in page, a connection
  dropped half way), any answer with an error status (400 or above) or that is a file, and any start that has not
  drawn within 20 seconds ends on a plain screen with a Try again button, worded for what happened. The app also tries
  again when it comes back to the front, and if Keel had drawn but its page is empty by then (a script cleared it, or a
  page of Keel's address with nothing in it took its place), it loads Keel again, so reopening the app is a way back. Once Keel has
  opened once, its service worker answers from the saved copy within those 20 seconds when the network fails; it
  passes a server's error status through, so that case still shows the screen. After Keel has drawn, a page that
  answers with an error never replaces it: Keel stays as it was and the app says the page didn't open. If the page's
  process stops (the system freeing memory), the app loads the address it was on again; Keel keeps its tab in memory,
  not in its address, so it comes back on its start page.
- **Explains the camera.** `NSCameraUsageDescription` says why Keel asks for the camera (a photo of a receipt). The photo
  picker and file picker need no permission and no native code.

## The purchase

`Purchases` in `ios/Keel/Store/` is the one place that talks to StoreKit. Nothing in the web app reaches it yet: the ops
on the `keel` channel come later and call it. It decides nothing about access. Keel's server does, by asking Apple about
a transaction, so all the app hands out is transaction ids.

| Call | What it does | Answers |
| --- | --- | --- |
| `freeMonth()` | Asks Apple about the plans each time, and keeps nothing | `available`, `used` or `unknown` |
| `open(tag:over:)` | Shows the purchase screen; every purchase on it carries `tag`, a UUID | `purchased(id)`, `restored(ids)`, `awaitingApproval` or `cancelled` |
| `restore()` | `AppStore.sync()`, which can show Apple's sign-in, so only for a person's tap | The ids of the subscriptions now running |
| `unfinished()` | Lists what Apple has handed over and nobody has acknowledged | Ids |
| `acknowledge(_:)` | Finishes that transaction | An error if it is not held |
| `manage(in:)` | Apple's own sheet for changing or cancelling | |

- **The screen is Apple's** `SubscriptionStoreView`: the plans, their prices in the buyer's currency, the free month and
  the price after it, and the button. Above it are Keel's mark and Keel's own words (`PurchaseText`). They mention the
  free month only when Apple says this account can have it **and** every plan on the screen gives one. Eligibility alone
  is not enough: Apple documents that it can be true for a plan with no offer.
- **Restore Purchases is the app's button**, not Apple's, which tells the app nothing about what it found.
- **A purchase is not lost.** A transaction stays unfinished, on Apple's record, until it is acknowledged, so one bought
  just before the app was killed is still listed at the next start. The app listens for transactions from launch, which
  is how an approved Ask to Buy or a purchase finished in Settings arrives. If the screen is still open then, it closes
  with that purchase, but only for a transaction with this visit's tag that is neither refunded nor expired.
- **One screen at a time.** A second `open` while one loads or shows is `busy`, and so is one while any other sheet is up.
- **One action at a time on it.** While Apple has a purchase or a restore in hand the screen cannot be closed and
  Restore is off, and during a restore so are Apple's plans and their button. Should the two taps all but meet, nothing
  ends the visit or asks anything until both are over, and then the purchase just paid for is the answer. A transaction
  that arrives from outside meanwhile waits too. `open` names one purchase at most, so its caller asks `unfinished`
  after every answer.
- **Nothing is asked on a screen that is leaving**, and an alert already on its way in settles before the screen goes.
  UIKit stops the app when an alert and the screen under it move at once, which a purchase arriving from outside can do.
- A tag that is not a UUID is refused before StoreKit is asked. If the plans do not load, nothing opens: `unavailable`.
- Terms of Service and Privacy Policy open `/terms` and `/privacy` on Keel's own address. Before this ships, neither page
  may have a mark left, and Cloudflare Access must not cover that address ([PUBLIC-PAGES.md](./PUBLIC-PAGES.md)).

The icon and the images of the mark in `ios/Keel/Assets.xcassets` are drawn by `npm run generate-icons` from
`public/icons/` and `ios/art/`, with the web app's other icons. The colours in the asset catalogue copy the web app's
background, text and brand colours in `src/ui/theme.css`.

## What the web app does

Everything a person sees after the opening: the screens, safe areas (Keel draws under the status bar and home
indicator itself), the keyboard, the photo picker, the offline banner and read-only mode, the saved copy. The app adds
no native controls on top of the page.

## Not built yet

Notifications and the number on the icon, and the page's side of the purchase. Any of them that takes messages from the
page adds an op to the `keel` channel rather than a handler of its own, so the one rule (`Routing.acceptsMessage`) stands
in front of it.

## Known limits

- Keel's own script can still replace the page with another page of Keel's address, which stays until the person
  leaves the app and comes back (when that page has nothing in its root) or force-quits.
- A site whose app is installed opens in that app rather than Safari.
- A navigation that arrives more than a second after the tap, such as a slow redirect, is asked about.
- A second launch while Keel's server answers with an error shows "Keel isn't answering properly", not the saved copy:
  Keel's service worker passes the error through.
- The wording of the screens assumes the usual cause: "Keel didn't load" also covers a start whose scripts never
  arrived, and "Another page wants to open first" cannot tell a Wi-Fi sign-in page from any other redirect.
- If a sheet is still closing, the app says nothing about a page that didn't open.
- A script that waits for any touch and navigates within a second counts as the person's touch.

## Checked in the simulator only

The simulator shares WebKit with a phone but not its signing, network or hardware. What was run there, on iOS 27: first
launch, relaunch with no network on the saved copy, the "can't be reached" screen after no network, an untrusted
certificate, a page dropped half way, a server that never answers, a 500 and a 404, a redirect to another site at
launch and three returns to the app, Try again, light and dark, a phone with a Dynamic Island and one with a home
button (the home-button phone not since the second round of review, so the latest changes are unchecked there), links
to other sites tapped and pushed by a script, other apps' addresses clicked by a script, other sites in
frames, each download and two at once, a new window redirected to a file, an over-long file name, files left by a
closed share sheet, a page whose scripts fail to load, an error page after Keel drew, a page asking to leave in a
loop, a timed refresh and a script-submitted form to another site, long presses on mail, phone and web links, the
text-selection menu, a drag, printing the expense report, a blank page by script, a page emptied by script and a
return to the app, print from a frame and in a loop, the `keel` channel from Keel's page, from a frame inside it (through its own handler and its parent's) and from
another port and scheme (by its tests), the receipt photo picker and the keyboard in the add form. The purchase ran
against Xcode's local store: buying, with the free month available, used and not set up, backing out, a failed and an
interrupted purchase, Ask to Buy approved, a failed renewal with and without the grace period, a refund, Restore, and
the app killed before a purchase was acknowledged. The sign-in ran against the stand-in: with each provider, over a
saved copy, cancelled in each place, failed, and with the page's process killed under the sheet.

What only a signed build on a phone can settle:

- The sign-in's return to an https address, and all that hangs on it ([the list](./SIGN-IN-IPHONE.md#what-a-signed-build-needs)).
- The purchase with Apple's sandbox or the App Store: the real plans and prices, Apple's payment sheet and sign-in,
  Restore on a second phone, and that the header's words agree with what Apple shows in other countries.
- The offline start on an `https` address, with the phone in airplane mode.
- That iOS keeps the saved copy when the phone is short of space, and across an App Store update.
- The keyboard with the predictive bar, while scrolling.
- Take Photo from Add receipt, and the upload on save.
- That a phone's long press and haptic press give no menu or preview, as the simulator's long press does.
- That a phone's touches reach the app's touch record as the simulator's clicks do, including with VoiceOver, which
  activates a link without a touch on it (expect "Leave Keel?" then).
- The status bar's colour when Keel's own Appearance setting differs from the phone's.
