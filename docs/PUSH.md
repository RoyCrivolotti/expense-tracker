# Web push

For a contributor changing how the app tells a phone that a captured payment is waiting. It covers what is stored, the
routes, the Settings card, what the service worker does, and how the capture Worker sends one. The payments themselves
are in [CAPTURE.md](CAPTURE.md), and the card that reviews them in [CAPTURE-REVIEW.md](CAPTURE-REVIEW.md).

## What a subscription is

When a person allows notifications on a device, the browser hands the app a subscription: the push service's URL for
that device (the endpoint) and two keys, the device's P-256 public key and a 16-byte auth secret. A sender encrypts
each message to those keys (RFC 8291), so the push service relays bytes it cannot read, and signs its request with the
deployment's VAPID key pair (RFC 8292), whose public half the browser was given at subscribe time. On an iPhone or iPad
only a web app added to the Home Screen can subscribe, the permission must be asked from a tap, and the push service is
Apple's.

The keys are the browser's own public material, not secrets, but a stored row still lets its holder send to that
device, so the table is read only by its owner's routes and by the sender, and the list route never returns the
endpoint or the keys.

## What is stored

Migrations [0044](../migrations/0044_push_subscriptions.sql) and [0051](../migrations/0051_push_session.sql).

- **`push_subscriptions`**, one row per device: id, owner, endpoint, the two keys, a label the device gave itself
  ("iPhone"), when it was saved, and the last send's time and the push service's status. The endpoint is kept as the
  sender will address it (the URL parser's spelling) and is unique, so a device saved again refreshes its row, keeps its
  id and forgets the last status, and a device another person signs in on becomes theirs: holding the endpoint is the
  proof of holding the device. A person holds at most 10 devices, checked inside the insert; a refresh never counts
  against it. `session_hash` is the [session](SIGN-IN.md#sessions) it was saved in: it is sent to, and listed, only
  while that session is live, and a send is no use of it. NULL, a device saved behind Cloudflare Access, is always sent
  to. Signing in again in a browser moves its devices to the new session, found by the old cookie even when an earlier
  answer was lost (`sessions.replaces`), or deletes someone else's. Signed-out devices are kept for that, up to the cap.
- **`push_settings`**, one row per person: `mode` (`each`: a push per payment as it arrives; `daily` or `weekly`: one
  summary at a set hour), the `time_zone` the browser reported when the choice was saved (a name `Intl` accepts, which
  is what browsers report), and when the last summary went out. A person's first device writes the default, `daily` in
  that device's zone; a later device leaves a choice alone. No code names a country.

## Routes

All behind the sign-in and the signed-in person's own. These writes leave the dataset revision alone
([`_middleware.ts`](../functions/api/_middleware.ts)), since no ledger reader sees them.

| Route | Answers |
| --- | --- |
| `GET /api/push-config` | `{ publicKey }`: the `VAPID_PUBLIC_KEY` Pages variable when it is a base64url P-256 point (87 characters), else `null`, which the Settings card reads as "not set up" |
| `GET /api/push-subscriptions` | `{ devices: [{ id, label, createdAt, lastSentAt, lastStatus }], settings: { mode, timeZone } }`, newest device first; `settings` is `null` before any choice |
| `PUT /api/push-subscriptions` | `{ id }`. Body (at most 2 KB): `{ endpoint, keys: { p256dh, auth }, label, timeZone }`, what `PushSubscription.toJSON()` gives plus the device's name (at most 40 characters, no control characters, "Device" when blank) and the browser's zone. The endpoint must be `https` on a known push service host (Apple, Google, Mozilla, Microsoft) on the default port; `p256dh` an uncompressed P-256 point and `auth` 16 bytes, both base64url; `timeZone` a name `Intl` accepts. Anything else is a 400 and nothing is stored. 409 at 10 devices |
| `DELETE /api/push-subscriptions/:id` | `{ ok: true }`, or 404 for another person's device or an id that is none |
| `PUT /api/push-settings` | `{ ok: true }`. Body: `{ mode, timeZone }` with `mode` one of `each`, `daily`, `weekly`; 400 otherwise |

The host rule exists because the sender POSTs to whatever endpoint is stored: a closed list keeps it from ever being
pointed at an address that is not a push service.

## Turning a device on

Settings, Capture, "Notifications" ([`PushSetting.tsx`](../src/ui/settings/PushSetting.tsx), its own lazy chunk in the
capture bundle budget). Each device is turned on from that device, and the card says where this one stands:

- **Not installed** (an iPhone or iPad outside the Home Screen app, read from `navigator.standalone`): add the app to the
  Home Screen first. Nothing is read from the server.
- **Unsupported** (no Push API): turn it on from the phone.
- **Not set up** (`GET /api/push-config` has no key): the deployment has no VAPID pair yet.
- **Denied** (`Notification.permission`): iOS never asks twice, so the card points at the device's Settings.
- **Off**: "Turn on for this device" asks the permission and subscribes in the same tap, as iOS requires, and saves the
  subscription with the device's name (`src/config/device.ts`) and the browser's zone. The row's id is kept in the
  browser under the person's own key (`expense:push-device:<owner>`), so the card knows which device is this one.
- **On**: every device with its name, when it was saved, when something was last sent and whether it was delivered, this
  one marked; "Turn off" unsubscribes this device and forgets its row, or forgets another device's row; on the app's own
  sign-in, after how many unused days this device goes quiet (the server's `idleDays` for the session); and the choice,
  three radio rows with the zone under them. Turning a device on does not choose "For every payment": a person's first
  device saves the default, the daily summary at 20:00. A line under the rows says what the chosen mode gives and, for
  the summaries, where to ask for every payment.

When the card opens holding a subscription the server does not know: with no row remembered in the browser (a fresh
sign-in, cleared storage) it is saved; with a remembered row that is not listed, it was turned off from another device or
its session is over, so the browser lets the subscription go, and the person turns it on again here if they want it. A
browser with no service worker ready within five seconds (a dev server, a failed registration) reads as unsupported.

## What the service worker does

[`src/sw/push.ts`](../src/sw/push.ts), pure, wired in `sw.ts`. The sender encrypts a small JSON payload:
`{ v: 1, kind: "payment", id, url, amountCents, currency, merchant, open }` for one payment, or
`{ v: 1, kind: "summary", url, count, totalCents, currency, open }` for a daily or weekly summary, each with what the
sender worked out about the payments when it could ("What the notification says", below).

- **Every push shows a notification**, whatever it holds: a push that shows nothing costs the web app its permission
  on iOS. The words are in "What the notification says"; a payload that cannot be read says "Payment to review", "Tap
  to see it". The tag is the recommendation id (or `review-summary`), so a device that was off gets one notification
  per payment, not one per retry. `open` goes on the app icon's badge where the device has one.
- **The icon's number is the app's count**, the Dashboard tab's number (so not a payment announced for a later day,
  until that day), whatever the push setting. A push sets it from `open`; the app sets it again whenever its own count
  changes (a payment added, dismissed or linked, an undo, midnight) and each time a read of the list lands, and clears it
  at zero, as signing out does. While the app is closed and no push comes it can be stale: a payment decided on another
  device, or one that expired, leaves the old number until the next push or the next open. A browser without the Badging
  API (Firefox, or a tab that is not an installed app) shows no number, and one that refuses the call leaves the icon as
  it was. On an iPhone the number shows only once notifications are allowed; until then the call still stores it.
- **Open windows are told.** After the notification is shown, every open window of the app gets one message,
  `{ type: "review-changed" }`, and the app reads the payments to review again ([CAPTURE-REVIEW.md](CAPTURE-REVIEW.md),
  "Keeping the list current"). The message carries no data and is sent for a push that could not be read too. It is
  never allowed to fail the push: a window that cannot be reached reads the list when it returns to the foreground.
- **A tap** opens the payload's URL inside the app and never another origin: an open window of the app is brought
  forward and sent there, else one is opened. The URL is `/?review=<id>`; the review card, which mounts once there is
  something to review, opens that payment's form as "Review" would, once, and takes the id off the URL. A payment no
  longer waiting opens nothing, and the card is there. A summary's URL is `/`. The tap itself needs no message: navigating the window reloads the page, which reads the list.

## What the notification says

A notification says what a tap would save and whether the payment is ready, so the person knows from the lock screen
whether it is a tap and "Add" or a real look. The sender works that out; the service worker only words it.

| | Title | Text |
| --- | --- | --- |
| One payment, ready | `57,30 € · Supermarket` | `Ready to add as Groceries` (`as a refund · Health`, `as income · Salary`) |
| One payment, in doubt | `18,90 € · Pharmacy` | `Needs a look: saved once` |
| One payment the bank announced | `47,15 € · Power Co` | `Announced, due 14 Dec` (`Announced, arrives 14 Dec` for money coming in), never ready: the payload carries `reason: "announced"` and `due` |
| Several | `5 payments to review` | `4 ready to add · 1 needs a look`, then `18,90 € · Pharmacy: saved once` when exactly one needs a look, else the money each way, `129,40 € out · 3.200,00 € in` |
| The sender could not say | `Payment to review`, or `5 payments to review` | The amount and the merchant, or `Total 48,20 €`, else `Open the app to go through them` |

The name is the review row's (but for a merchant known only from rows typed by hand, below): the monthly series that
fills the payment, else the person's own for the merchant, else the merchant in the bank's text, else "New payment"; a bank's
whole sentence is never shown. Amounts are written the device's way, with thousands always grouped as the app's own
screens write them (`3.200,00 €`, where a Spanish locale alone would write `3200,00 €`). A summary of one payment reads
as that payment. "All 3 ready to add", "Both need a look" and the like stand in when the payments all fall on one side.

What the lock screen shows that the bank's own push did not: the person's category; their own name for a merchant,
when they have given it one; and whether the payment is ready or why not. A summary, which used to carry a count and
a total, also names one payment's amount and name when exactly one waits or exactly one needs a look. It never shows
an account's name or a balance.

**One rule, on the server.** [`notice.ts`](../src/domain/capture/notice.ts) reads a payment as the list route gives it
(the suggestion, the card bill, "Same payment?") and runs the review card's own test for one tap
([CAPTURE-REVIEW.md](CAPTURE-REVIEW.md), `reviewReasons`), so "ready" on the lock screen is the same question as "Add"
on the row. The capture Worker reads one page of that list (100 payments) for both kinds of notification. A reason is
sent as a code and named in the order the row picks its note, with "Same payment?", which the row asks as a question of
its own, second; the totals follow the card's (`waitingTotals`).

**Monthly series.** A payment that fits a monthly series is matched by the function the card uses
(`matchPushesToSeries`), and what a fit does to one tap is one rule for both
([`seriesTap.ts`](../src/domain/capture/seriesTap.ts)). So a payment the row would fill from a series says "monthly
bill?" ("monthly payment?" for money coming in), two series say "which monthly bill?", a series paid from another
account says "check the account", and an investment series says "check the type". The server runs the match in
its cautious form: it does not know which series the person stopped on a device, nor which payments that device holds,
so a charge another waiting payment took never takes a hint away, and a fit that asks for nothing itself does not
stop a card bill being asked about.

The Worker does not read every series for this. It reads the descriptions of the person's rows at the waiting
payments' prices, from 130 days before the oldest waiting payment to 10 days after the newest, through the date index,
then every row of those descriptions through the description index
([`d1CaptureNotices.ts`](../functions/_shared/adapters/d1CaptureNotices.ts)). A series a payment could fit always has
such a row, since it waits for a charge for a few months only. What that costs: the first read is the owner's rows of
those days, about 3,900 for a ledger of 100,000 rows over ten years when everything waiting is recent, and more when
a payment has waited long, since the window starts from the oldest. The second is every row the person ever logged
under each description found, whether or not it is a series: about 120 for a monthly bill of ten years, and thousands
for a description typed several times a week that happens to have one row at a waiting price. Both are index searches
with no scan of the table. More than 200 descriptions found is refused, and the notification then says what it could
before, so no series is left out unnoticed.

The server knows less than the device, and the form always shows the truth before anything is saved:

| Doubt | Server | What the notification says |
| --- | --- | --- |
| Amount, currency, type, merchant, new wording, amount re-read, "Same payment?" | Knows | The same as the row |
| Category or account no longer in use | Knows, from the person's categories and accounts | "no category", "which account?" |
| Budget month near midnight | Knows the calendar and the rollover day, not a settled statement | "budget month?" for every edge the device finds, and for one the device drops because the open month is settled and has moved on |
| A monthly series the payment fits, or two | Knows, from the person's rows | "monthly bill?", "which monthly bill?", "check the account", as the row |
| A name that is a monthly charge of one fixed price, at another price | Knows, from the series read for the person's own name of each payment | "not the usual price", as the row, which also says the price |
| A shop saved under two or more names | Knows | The reason under the count: "name not settled", "no category", "still learning" or "saved once", where the row says "N names used before" |
| A monthly series the person stopped on a device | Does not know: the stop is kept on the device | "monthly bill?" where the row offers Add, and "which monthly bill?" where the row reads a stopped series the person's name points at as a rename |
| Two waiting payments that fit one month's charge | Does not know which of them the device holds (it lists 50, the server reads 100) | "monthly bill?" for both, where the row asks about the older only |
| A card's bill | Knows what the list knows | "card bill?", also for a remembered sender where the row offers "Mark paid" |
| A merchant known only from rows typed by hand | Does not know | "no category" where the row offers Add, or says "Still learning" for a single typed row ("new spelling" when the shop was saved under another spelling of its bank name), until the first payment of that merchant is added from a notification; after it, "saved once" where the row says "Still learning" or "Name not settled", since the hand-typed row makes "only once" untrue |
| A decision held for undo on the device | Does not know | Counts the payment until the decision is sent |

Every difference above is one way: the lock screen asks for a look where the row offers a tap. Where the server
cannot vouch for something that would remove a doubt, it keeps the doubt, so no case is known in which it says "ready"
and the row says "Review".

A notification that could not be worked out (more than a page open, a failed read, a payment decided between two
reads) carries what it carried before, the amount and the merchant, or the count and the total, in the words of the
last row of the first table.

The payload adds, for a payment: `ready`, and `type` and `category` or `reason`; `merchant` is then the name and
`amountCents` the amount that would be saved. For a summary: `ready`, `look`, `outCents`, `inCents`, `lookOne` (the
payment that needs a look, when exactly one does) or `only` (the payment, when one waits). A service worker that does
not know a field ignores it, and one that gets none of them shows the fallback row, so the Worker and the app can be
deployed in either order.

## How the capture Worker sends one

[`notify.ts`](../workers/capture/src/notify.ts) and [`webpush.ts`](../workers/capture/src/webpush.ts), on WebCrypto
alone. When a push from the phone makes a recommendation of its own and its person chose `each`, the Worker answers the
phone first and then, inside `ctx.waitUntil`, sends one message to each of the person's devices. A push that joins an
open recommendation, a replay, and a person on `daily` or `weekly` send nothing, and neither does a Worker without its
keys: it captures exactly as before.

- **Message.** The payload above, encrypted to the device's keys with a fresh salt and sender key each time (RFC 8291,
  `aes128gcm`), POSTed to the stored endpoint. It says what the payment would be saved as when the Worker can read it
  from the list ("What the notification says"). The merchant is in the payload only when the template knows where it
  sits in the wording, so the whole bank text never goes.
- **Headers.** `TTL: 86400` (less when the device's session ends sooner), `Urgency: high`, `Topic` the recommendation id
  without its dashes (32 characters, so a device that was off gets one notification per payment), `Content-Encoding:
  aes128gcm`, and `Authorization: vapid t=<jwt>, k=<public key>`. The JWT (ES256, RFC 8292) is minted per push service
  and reused for an hour, as Apple asks.
- **Answers.** 2xx is recorded on the device row (`last_sent_at`, `last_status`, which Settings shows). 404 and 410 mean
  the push service no longer knows the device, so its row is deleted. Anything else, or a failed request, is logged and
  not retried: the next payment is the retry. A push service that has not answered in 10 seconds is given up on and
  logged as `timeout`, so a slow one cannot hold the Worker's background task until the platform ends it.
- **Log.** One `event: 'push'` line per device, or one for the reason nothing was sent: `outcome` (`sent`, `gone`,
  `failed`, `skipped`), `reason` (`ok`, `expired`, `push-service-error`, `network`, `timeout`, `not-configured`, `no-devices`,
  `summary-mode`, `nothing-waiting`, `invalid-zone`, `already-sent`, `exception`), `status`, `devices` and `ms`. Never the endpoint, a key, the owner or any payment text.
- **A send never fails the capture.** It runs after the response is decided and catches everything.

## Daily and weekly summaries

[`summaries.ts`](../workers/capture/src/summaries.ts) and [`summaryDue.ts`](../workers/capture/src/summaryDue.ts), run by
the capture Worker's hourly cron (`[triggers]` in `wrangler.toml`, `scheduled` in `index.ts`). Cloudflare's cron is in
UTC and knows nothing of a person's evening or of summer time, so every run asks each person with a summary mode what
time it is in their stored zone, which the platform's own `Intl` rules answer.

- **Due.** From 20:00 local to midnight, every day for `daily` and on Monday for `weekly`, until a summary is recorded
  for that local date. A run an hour or three late still sends that evening, two runs in one evening send once, and a
  run after midnight sends nothing for the evening it missed. A zone on a half hour (India) is reached at 20:30, the
  first hourly run past 20:00. A zone the platform does not know, or a blank one, is logged as `invalid-zone` and left
  alone.
- **Once.** Before sending, the run claims the person's evening with one statement,
  `UPDATE push_settings SET last_summary_at = ? WHERE owner = ? AND last_summary_at IS <the value it read>`, so of two
  runs at once only one gets a changed row and sends; the other logs `already-sent`. The send is not retried if it then
  fails: the next evening is the retry, as the next payment is for a push per payment.
- **Nothing is sent, and nothing is claimed,** when the person has nothing open (`nothing-waiting`) or no device
  (`no-devices`), so iOS never sees a push with nothing to show, and a payment that arrives later the same evening still
  gets its summary.
- **Message.** `{ v: 1, kind: "summary", url, count, totalCents, currency, open }`, with the split when the Worker
  could work it out ("What the notification says"). The total is there only when every open payment has an amount and
  they share one currency. `url` is `/` for several payments and `/?review=<id>` for exactly one, so a tap opens its
  form as for a push per payment. Headers are the same as for one payment except `Topic: review-summary`, so a phone
  that was off for days gets the latest summary only.
- **Log.** The same `event: 'push'` line per device, plus one line per person who was skipped and why. With no VAPID
  secrets the cron logs `not-configured` once for the run, not once per person. A failure for one person or device
  stops no one else, and a 404 or 410 deletes that device's row.

Deploying the Worker puts the trigger live (the "Setting it up" steps below); `wrangler deploy` reads it from
`wrangler.toml`. Until then no summary is sent and a person on `daily`, the default, hears nothing at all.

## Setting it up

Everything below changes Cloudflare and needs the account owner's say-so. Do staging first, then production, and
check one real payment on staging before production. Staging and production each get their own key pair: a saved
subscription is bound to the public key it was made with, so devices are never shared between them anyway, and a leaked
staging private key then cannot sign for production.

1. Generate a key pair on your own machine. It prints two lines and sets nothing:

   ```bash
   node scripts/vapid-keys.mjs
   ```

2. Deploy the capture Worker version that sends. A merge to `main` deploys it to staging and production
   ([CAPTURE-WORKER.md](CAPTURE-WORKER.md), "Deploying it", which also has the commands to run it by hand). The secrets
   in the next step are set for each environment, staging first, each with its own key pair.

   A deploy of the app made from a feature branch only makes a preview of its pages, so the live staging site shows a
   change once its branch is merged into `main` and deployed from there.
3. On the capture Worker (`<staging-worker>`, then the production one), set three secrets. The private key is the
   `VAPID_PRIVATE_KEY` line and only ever goes here. `VAPID_SUBJECT` is the app's own https origin, such as
   `https://<staging-app-host>`, with no email address in it, so no token carries one:

   ```bash
   npx wrangler secret put VAPID_PRIVATE_KEY --name <staging-worker>
   npx wrangler secret put VAPID_PUBLIC_KEY --name <staging-worker>
   npx wrangler secret put VAPID_SUBJECT --name <staging-worker>
   ```

   Each `secret put` makes a new Worker version, so after three there are three more versions than before. When rolling
   back, name the version you want: a rollback keeps the secrets that version had, which are the ones set before it was
   made.
4. On each Pages project (staging, then production) set `VAPID_PUBLIC_KEY` to the same public value as a plain variable,
   so `GET /api/push-config` can hand it to the browser. The Pages deploy must follow it, since variables apply to new
   deployments.
5. Install the app to the Home Screen on a phone and turn notifications on in Settings. Choose "For every payment"
   there: turning on leaves the daily summary at 20:00 chosen, which sends nothing until the evening. Then
   send one test payment by hand to the staging Worker, with a capture key of your own from Settings. The values are
   invented; the body needs `app`, `title`, `body` and an ISO-8601 `date`:

   ```bash
   curl -sS -X POST https://<staging-worker-host>/capture \
     -H 'Authorization: Bearer <your-capture-key>' \
     -H 'Content-Type: application/json' \
     -d '{"app":"Test bank","title":"Card payment","body":"You paid 4,20 EUR to Example Cafe","date":"2026-01-15T12:00:00+01:00"}'
   ```

   It answers `{"ok":true}`, the phone shows "Payment to review", and the device row's status in the card turns to 201.
   Delete the test recommendation and the key afterwards.
6. Check the hourly trigger. It is part of `wrangler.toml`, so the deploy in step 2 already carries it. The Worker's
   Triggers page in the dashboard lists one cron, `0 * * * *`. The first run after 20:00 in your zone sends your
   summary if a payment is waiting, and the Worker's Logs show an `event: 'push'` line for it.
7. Repeat for production, after migration 0044 is on that database.

The public key given to a browser at subscribe time must be the one the Worker signs with. Replacing the pair later
leaves every saved subscription unusable (the push service answers 403 or 410), and each device must turn
notifications off and on again.
