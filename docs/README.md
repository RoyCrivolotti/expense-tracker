# Docs

For anyone looking for a doc: each is written for one audience, named in its first line.

| Doc | Audience | Holds |
| --- | --- | --- |
| [GETTING-STARTED.md](./GETTING-STARTED.md) | User | How a person starts: signing in, setup, the first month, older payments, the phone, Capture, Goals. Generated from the text the app shows |
| [CHANGELOG.md](./CHANGELOG.md) | User | What changed in the product |
| [SCREENSHOT-GALLERY.md](./SCREENSHOT-GALLERY.md) | User | The UI, screen by screen |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Contributor | Layers, and the rules the code must keep obeying |
| [CONTENT-POLICY.md](./CONTENT-POLICY.md) | Contributor | What a page may load and contact (the Content-Security-Policy), why, and how to change it |
| [PUBLIC-PAGES.md](./PUBLIC-PAGES.md) | Contributor, operator | The privacy policy, the terms and the support page: where they are, what they may not use, and what has to be settled before anyone is sent to them |
| [LEDGER-MODE.md](./LEDGER-MODE.md) | Contributor | How the browser holds and reads a ledger in parts: the start, the session, the lists in pages, the writes, and what a window asks the server |
| [API.md](./API.md) | Contributor | Every read and bulk route: parameters, bounds, errors, caching, cost |
| [RECEIPT-PHOTOS.md](./RECEIPT-PHOTOS.md) | Contributor | What is taken out of a receipt photo before it is stored, and what is left |
| [CAPTURE.md](./CAPTURE.md) | Contributor | Bank-push capture: the capture key, its routes and what it may and may not do |
| [CAPTURE-REVIEW.md](./CAPTURE-REVIEW.md) | Contributor | The Dashboard card that reviews captured payments: the fields, one tap, "Same payment?" |
| [CAPTURE-SAME-PAYMENT.md](./CAPTURE-SAME-PAYMENT.md) | Contributor | When two captured payments may be the same one, and what each answer does |
| [CAPTURE-CARD-BILLS.md](./CAPTURE-CARD-BILLS.md) | Contributor | A payment that may be a deferred card's monthly bill: the rules, the screens, marking the statement paid |
| [CAPTURE-CORRECTIONS.md](./CAPTURE-CORRECTIONS.md) | Contributor | What a saved payment taught capture, when its row is edited or deleted afterwards |
| [CAPTURE-WORKER.md](./CAPTURE-WORKER.md) | Contributor | The capture Worker: refusals, what it stores, deploying it, reading its log |
| [CAPTURE-SHORTCUT.md](./CAPTURE-SHORTCUT.md) | Operator | The iPhone shortcut behind "Connect this iPhone": what the button does, building the shortcut tap by tap, publishing its link |
| [CAPTURE-SHAPES.md](./CAPTURE-SHAPES.md) | Contributor | How any push is read into a template and its numbers, without a bank or language word, source words, and what to do when a bank is read wrong |
| [PUSH.md](./PUSH.md) | Contributor | Web push for captured payments: a device's subscription, the person's choice of a push per payment or a summary, and the routes |
| [SUBSCRIPTIONS.md](./SUBSCRIPTIONS.md) | Contributor | Who is entitled to write: the subscription states, the one function that decides, and why an error never entitles |
| [SUBSCRIPTION-PAGE.md](./SUBSCRIPTION-PAGE.md) | Contributor | What the page says of a subscription: the card and line by state, the removal day, and what a change made without one does |
| [IOS-APP.md](./IOS-APP.md) | Contributor | The iPhone app: building it in the simulator, its settings, what it does itself and what the web app does |
| [IOS-PURCHASE.md](./IOS-PURCHASE.md) | Contributor | The purchase in the iPhone app: what the page and the app say to each other, what each has to hold to, and why only the server is believed |
| [BEHAVIOR.md](./BEHAVIOR.md) | Contributor | How import, instalment plans, recurring suggestions and budget months behave |
| [TESTING.md](./TESTING.md) | Contributor | Test layers, coverage gates, local test tooling |
| [GOALS-MODEL.md](./GOALS-MODEL.md) | Contributor | The Goals projection engine and its assumptions |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Operator | Hosting, access control, migrations, backups, receipts |
| [APP-FILES.md](./APP-FILES.md) | Operator | The private bucket for deployment files that are not user data |
| [BACKUPS.md](./BACKUPS.md) | Operator | The resumable backup, what the daily run clears after it, and restoring from either form |
| [ACCESS.md](./ACCESS.md) | Operator | Checking the signed Cloudflare Access token on every request |
| [SIGN-IN.md](./SIGN-IN.md) | Operator | Keel's own sign-in with Google and Apple: which hosts use it, the provider settings and what a missing one does, sessions, who may write, the status answer, the operator's rules |
| [SIGN-IN-BROWSER.md](./SIGN-IN-BROWSER.md) | Contributor | On a host of Keel's own sign-in: what the browser keeps for a person, under which key, and what each answer of the server does to it |
| [SIGN-IN-NEW-LEDGER.md](./SIGN-IN-NEW-LEDGER.md) | Contributor | What a person who signs in for the first time sees and may reach until they start a ledger, the route that starts it, and which version of the terms is kept |
| [SIGN-IN-CHANGES.md](./SIGN-IN-CHANGES.md) | Operator | What it takes to change who can get into an account: the routes that confirm it is the person, what that does and does not protect against, and how a person is removed |
| [SIGN-IN-APP-REVIEW.md](./SIGN-IN-APP-REVIEW.md) | Operator | How Apple's reviewer signs in with a code: what to set and clear for each review, what the code opens, the demo ledger |
| [SIGN-IN-IPHONE.md](./SIGN-IN-IPHONE.md) | Contributor, operator | Signing in from the iPhone app: where the trip ends, what the page and the app say to each other, and the setting that turns it on |
| [OPS.md](./OPS.md) | Operator | Staging setup, the scripts, the demo account |
| [MEASURING.md](./MEASURING.md) | Operator | Measuring rows billed per route on a deployed D1, safely |
| [SCALING.md](./SCALING.md) | Engineer deciding | How data reaches the browser, the platform limits, the design for large ledgers |
| [SCALE-PROOF.md](./SCALE-PROOF.md) | Engineer deciding | What opening the app and a large ledger cost, whole dataset against ledger mode, from 1,000 to 100,000 rows on one laptop |
| [ENGINE-HISTORY.md](./ENGINE-HISTORY.md) | Engineer deciding | How much history each engine and screen reads |
| [decisions/](./decisions/) | Engineer deciding | Short records of design choices, with what was not chosen |

The writing rules are in [AGENTS.md](../AGENTS.md#documentation).
