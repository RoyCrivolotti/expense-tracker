# Testing — expense-tracker

For contributors writing or running tests. Stack: **Vitest** + **React Testing Library** (hooks) + in-memory D1 (Pages Functions).

## Commands

```bash
npm test              # all unit + integration tests
npm run test:coverage # same, plus a coverage report + global threshold check
npm run coverage:diff -- --base <sha>  # % of THIS diff's changed lines that are covered
npm run verify         # migration docs, docs size, PII check, format:check + lint + typecheck side by side, test:coverage, build, bundle budget, service worker, content policy
PARITY_TESTS=1 npm test   # optional parity test, needs a private export (see "Local parity tests")
```

## Layers

| Layer | Location | What it proves |
| --- | --- | --- |
| Domain / engine | `src/domain/**/*.test.ts` | Pure compute rules |
| Service / shared | `functions/_shared/**/*.test.ts` | Backup, auth, DB helpers |
| **API integration** | `functions/api/access/access.integration.test.ts`, `functions/api/expenses/expenses.integration.test.ts`, `functions/api/expenses/transactions/write.integration.test.ts` | Middleware + handlers + in-memory repo or D1 |
| Hub nav | `src/hubNavItems.test.ts` | Group grants → visible cross-app links |
| UI hooks | `src/ui/**/*.test.tsx` | Hook behaviour (RTL) |
| Real browser | `scripts/verify-*.mjs` | The layout jsdom cannot do (see below) |

## Pages Function integration tests

Use `functions/_shared/testing/invokeApiRoute.ts` for access routes (real middleware + in-memory D1).

Use `functions/_shared/testing/invokeExpenseApiRoute.ts` for expense routes (real middleware + injected in-memory `ExpenseRepository`).

Use `functions/_shared/invokePagesRoute.ts` for transaction write validation against mocked D1 ownership checks.

Use `functions/_shared/testing/expenseWorld.ts` (with `seedLedger.ts`) to run the whole expense API over a real SQLite database: the real middleware, the real D1 repository, and a log of every statement a request ran. The caller supplies the database, because the `functions/` typecheck has no Node types.

Example flows in `access.integration.test.ts`:

1. Owner reads all groups on `GET /api/access/grants`
2. Approve grants **expenses only** by default
3. Owner PATCH toggles finance/legacy/oncall; removing expenses purges D1 expense rows
4. Expense API returns 403 without the expenses group; access API still works

When adding a new protected route or group rule, extend that file first.

### Testing D1 batch atomicity

`functions/_shared/dbDeleteWithReassign.test.ts` stubs `env.DB.batch()` to assert both the
exact statements sent (so reassignment SQL stays owner-scoped) and that a rejected batch surfaces
as an error with zero partial writes. Reuse that `stubEnv()` helper for any future D1 adapter
change that must be all-or-nothing.

## Running the real SQL locally, and measuring scale

- `src/testing/sqliteD1.ts` and `seedSqlite.ts`: the real migrations and a D1-shaped wrapper over node:sqlite, so the real
  SQL runs in tests without Cloudflare. It rejects a statement that binds more than 100 values, as D1 does
  (`maxBoundParameters` changes that), but it cannot reproduce D1's billing or its limit of five terms in a compound
  `SELECT`. They live in `src/testing/` because the `functions/` typecheck has no Node types.
- `src/testing/syntheticLedger.ts`: a deterministic dataset of any size, in the shape and order the API returns, with fixed,
  quarterly and yearly series, plan instalments, flagged rows settled by a refund, negative investments, cancelled rows and
  refunds. Placeholder data only.
- `src/domain/ledger/partsOfDataset.ts`: the ledger parts computed from a whole dataset, which the SQL is held to
  (`dbLedgerParts.parity.test.ts`).
- `src/testing/transactionQueryKit.ts`: the awkward ledger (accents, `%` and `_`, ties on a date, withdrawals, a missing
  account) and a stand-in that records every statement it ran, for the paged-read tests.
  `src/testing/randomTransactionFilters.ts` is their seeded generator of filters.
- `*.scaling.test.ts` print what a route costs by ledger size when run with `SCALING_MEASURE=1` and `--reporter=verbose`
  (the command for the load path is in [SCALING.md](./SCALING.md)). The query-plan tests (`*Plans.test.ts`) run each statement through `EXPLAIN QUERY PLAN` and fail on a full scan of `transactions`.

## Real-browser checks

jsdom lays nothing out, so the unit tests for the Goals phone navigation and the section tabs write down every position they depend on. Playwright scripts measure the real thing in headless Chromium, and most in WebKit too, with demo or invented data and nothing real. Each starts its own server and stops it again. They need the browsers (`npx playwright install chromium webkit`) and take a minute or more, so none is part of `npm run verify`. `verify:goals-nav`, `verify:section-tabs` and `verify:opening` are run by hand only; the others run in CI too, in the browser workflows, which start when a PR touches what they measure.

| Command | What it checks |
| --- | --- |
| `npm run verify:goals-tabs` | The secondary chart picker on Goals' Chart view does not overlap at 390px, and shows every name whole. |
| `npm run verify:goals-nav` | The Goals phone navigation at 375x812 and 320x568, plus landscape and large text: the view row sticks under the header, the hero chart is above the bottom bar on first load, each Scenarios chip lands its section under the pinned stack, the marked chip follows the scroll and a tapped chip stays marked until the viewer scrolls, each view comes back where it was left (also after a link), the four labels are shown whole, Scenarios is not pinned on a short screen, and no control that Tab or Shift+Tab reaches is covered by the header, the row, the stack or the bottom bar. |
| `npm run verify:goals-desktop` | The wide Goals Plan page from 1024px to 1920px, in Chromium and (with `ENGINES=chromium,webkit`) in Safari's engine. It checks the layout, the levers bar, the scenario menu, the charts and tables and the toasts; what it measures is listed in the header of `scripts/verify-goals-desktop.mjs`. |
| `npm run verify:section-tabs` | The Analytics and Settings section tabs at 375x812 and 320x568: the bar sticks under the header at 44px (36px on a desktop with a mouse) with a fade beneath it, a section tapped from down the page lands its content flush under the bar, comes back where it was left, and the four labels ("Preferences" included) are shown whole with no sideways scroll; and no control that Tab or Shift+Tab reaches is covered by the header, a section bar, the Transactions bar or a day heading, or the bottom bar, on the dashboard, Transactions, Analytics and Settings at 375x812 and 1100x800. |
| `npm run verify:offline-start` | Run `npm run build` first. The built app, served the way Cloudflare Pages serves it, opens with no network after one visit, in its own font: the launch and a deep link, in Chromium and WebKit, and an API or Access URL opened in a tab is an error and not the shell. After a visit with a connection, a launch with none shows the copy of the ledger the app kept, read-only, and a launch with the connection back shows live data again. On a network or a server that takes requests and says nothing, the launch opens on the copy within the worker's and the app's limits, or ends on the connection screen with Try again when there is no copy, and an answer that comes later still opens the app, as soon for someone who presses Try again each time as for someone who waits; a reader down a list, of one page or of three, keeps their place when the server's rows replace the copy, also with the search box focused on a device kept busy as they arrive (WebKit scrolls to a focused field that changes size); a copy that names someone else is never shown; a 403 removes the copy and a 503 leaves it. A device that holds only the copy an older build kept of the whole dataset gets the connection screen, and the next visit with a connection replaces that copy. The update from the service worker that was deployed before the shell was precached installs and replaces it, an update whose shell cannot be fetched leaves the installed worker in place, and behind a stand-in for Access a launch with no session reaches the sign-in page. A session that ends over a saved copy opens the copy with the notice that the sign-in has ended, above the tab bar. Its button reaches the sign-in page in one press on a page slower than the worker's limit, and signing in comes back to the live app at the address the person was at; so does Sign in on the screen shown with no copy. An app opened with no network says the sign-in has ended when the connection comes back, with nothing pressed and one request. With no network, no answer or a 503 the notice does not show. On a host of the app's own sign-in: the copy is kept under the account, opens with no network, and stays when the session runs out; a session that is ended takes the copy and the per-person settings, in every tab, also when the answer comes after the copy has opened; a second person never sees the first one's row for one frame, and a tab the first left open changes hands, also when an answer about the first comes after the second has signed in; and an account that may not write is read-only from the start or from a refused write, with the lists still read. `EARLIER_DIST=<a build of an earlier commit>` also checks that what that build saved opens with this one, offline and online, and the other way round. A link pressed while scripts the app asked for are still loading is followed, and the app does not reload in its place, also in a browser that sends no `beforeunload`, as Safari on an iPhone does not. `ENGINES=chromium` for one engine, `ONLY=silent,slow` for the scenarios whose function names hold those words. |
| `npm run verify:load-failures` | Run `npm run build` first. Every script and stylesheet of the built app is made to fail in turn, in Chromium and WebKit, and every screen is opened: each opens or says why not, with a button that works once the file loads again. Then what one file cannot show: one automatic reload and no more, a stylesheet that fails once the app is drawn or is slow to come, a page left open across a deploy, an update with a file missing, no network on a first visit, files that never come, unsaved edits, an expense typed while a press waits for the server, an update that waited, a script or a stylesheet that is not the app's, two versions served in turn, a server that answers 503, the setup box, and a sign-in that comes back, and one that is done again over the app. It cannot be replaced by unit tests, since how a failed file behaves is the browser's and the bundler's doing. `FILES=GoalsTab` tries only files with that in their name, `ONLY=signin` only the scenarios whose function names hold it. The rules are in [a decision record](./decisions/files-that-do-not-load.md). |
| `npm run verify:content-policy` | Run `npm run build` first. In Chromium and WebKit, with the headers of the build: a script, request, frame, style or form put in the page is stopped, from the network and offline, and every screen, a receipt chosen, sent and shown, the report, its zip and the exports work with nothing refused. What the policy allows and why is in [CONTENT-POLICY.md](./CONTENT-POLICY.md). |
| `npm run verify:public-pages` | Run `npm run build` first. In Chromium and WebKit: `/privacy`, `/terms` and `/support` answer with their own page to someone who is not signed in, with scripts off and nothing asked of the API, and another missing path still answers with the app. With the app's service worker installed they are still the server's, on a slow connection too, and with no network the app does not stand in for them. They fit at 320px, 375px and on a computer, also in a wide font and with text twice as large, light and dark. |
| `npm run verify:new-ledger` | Run `npm run build` first. In Chromium and WebKit, against the real sign-in routes: somebody who signs in for the first time is asked for nothing and shown nothing of a ledger until they start one, and it is started once, pressed twice, in two tabs at once, after a reload in the middle, a lost answer or no network. A session that is over leads to where to sign in, the wrong button is not the one named afterwards, both public pages open and lead back, and no message moves a button at 320, 375 and 1280 px, in light and dark, nor does large text in a wide font leave the page. `SHOTS=<directory>` saves every state. |
| `npm run verify:delete-account` | Run `npm run build` first. In Chromium and WebKit, against the real routes: deleting an account from Settings, Account goes through the trip to the first sign-in and back, deletes once however often it is pressed, and says what is true when the server is slow, fails, says nothing, or already deleted the person on a try whose answer was lost. A trip cancelled or made with another account, a confirmation that ran out and a session ended elsewhere delete nothing. Offline the button is off. The red button is off in every frame the last question moves in. At 320 by 568, with a Shortcut and without, and at 1280 px, the sheet that asks to confirm shows its title, the address to confirm with, a line about what went wrong and both buttons whole, with nothing over them, and what scrolls says so; the last question's buttons are on the screen too. Afterwards nothing that names the person is in the browser, even when forgetting them is slow, and a tab closed or reloaded as the answer came has nothing of theirs after the next start. At today's address a note that forgetting is owed, planted by hand, deletes nothing, online or offline, and the owner's saved copy still shows. Apple's reviewer, signed in with the review code, goes on with Continue and deletes with no trip. The screen that says so stays until Done, and the sign-in screen and a reload say the account was deleted, at 375 and 1280 px in light and dark. `SHOTS=<directory>` saves every state. |
| `npm run verify:opening` | Run `npm run build` first. After a visit that installs the worker and keeps the saved copy, the app is opened again with the access check answering at once, after 150 ms and after 1.5 s, in Chromium and WebKit: every frame, the opening screen is up at least as long as the opening, it leaves within a fade of the app being ready, the mark does not move while it waits, and the header mark's own opening does not run under the screen and starts as the screen fades, so it is at most a fade in when the screen has gone (main's header, which started with the app, fails this on every start). Then a first visit on which the app's font comes while the screen is up: the mark and the word under it keep their size and place. Then a hidden start, as an installed app on an iPhone has: a headless browser never hides a page, so the check holds animation frames and has the page say it is hidden for a second while CSS animations run on, then shows it; the screen must still be up and the egg must start from its beginning. An egg that starts with the page fails this in both engines. Not in CI, since it samples frames. `ENGINES=chromium` for one engine. |
| `npm run verify:logo-press` | Presses the mark in the header and the sidebar (375 and 320 px phones, the icon-only sidebar at 900 px, a 1280 px desktop) in Chromium and WebKit. It pauses the press's animations and steps them through every 4 ms by hand rather than sampling frames, so a loaded machine cannot fool it: the first and last frames must be the mark at rest and no step may jump, which a press without the lead-in fails on its first frame. It also checks the button adds no room of its own, a finger has 44 px without covering the menu button, a tap, Enter and Space play it, a second press does not restart it, focus shows a ring, a press during the opening is ignored and not played after it, and reduced motion moves nothing. `ENGINES=chromium` for one engine. |
| `npm run verify:app-header` | The header on a phone, from 320 to 767 px, in Chromium and WebKit: the app's name and the month are shown whole, nothing leaves the header or lies over its neighbour, the mark of a saved month covers no letter and no arrow's sign, the arrows are at least 24 px wide and a press 14 px off the middle of one is not on the next, the month a screen reader reads lies over the one shown, and the header is as tall as `--exp-header` says. It writes every month of the year into the month control, on the latest month and on an earlier one (which has one button more), with and without the mark of a saved month, and under a six-letter name as well as the app's own. In Chromium also with the browser's text at 20, 24 and 32 px. CI runs it in Chromium, in the first part of the Goals browser check. `ENGINES=chromium` for one engine. |
| `npm run verify:chart-tooltip` | The Goals plan chart on a phone, in Chromium and WebKit: a press shows no card, writes the year on its line, and the list under the chart reads that year with its rows apart. It gives the demo plan six scenarios with names that wrap two to eight times, one of them a single word, some ended, presses the chart's first year and its last at 320, 375 and 430 px with the text at 16, 20 and 24 px, and fails if a card is laid out, the year is missing, off its line, out of the chart or over the text above it, the list or a screen reader names another year, a name or figure leaves its row, a name runs over its figure, a row reaches into the next, no name wrapped, or no figure at the last year says its line ended. A row whose figure leaves its name no room, as at 320 px with larger text, is printed and not measured sideways. In Chromium it then drags the page up to the list and fails if the year does not stay. At 1280 px it hovers the chart and fails if a card or the year on the line shows. CI runs it in WebKit and in the third Chromium part of the Goals browser check. `ENGINES=webkit` for one engine. |

`verify:goals-desktop` is run the same way (`CAPTURE_PORT=5490 npm run verify:goals-desktop`, a few minutes, `ENGINES=chromium,webkit` for both engines) after changing `src/ui/tabs/goals/desktop/`, the scroll padding the levers bar sets, or the Goals page width in the app shell. CI runs it too (`.github/workflows/verify-goals-browser.yml`: Chromium on Linux in four parts and WebKit on macOS as one job, since the Linux build of WebKit does not scroll or focus like Safari's and the account runs only five macOS jobs at once; about ten minutes for a Chromium part, about twenty for WebKit; a job that never gets a Mac is run again by itself, see "How CI runs the checks") on a PR that touches `src/ui`, `src/domain` or `src/data`, and on main after a merge, since two PRs that pass it alone can break it together. It is a separate check from Verify and GitHub does not require it before a merge (`main` has no branch protection).

`verify:review-card` runs in CI as its own check too (`.github/workflows/verify-review-browser.yml`, Chromium on Linux and WebKit on macOS) on a PR that touches the "To review" card, the add form or the sheet it opens in. It answers the list with invented payments (`scripts/verifyReviewCardData.mjs`) and measures what jsdom cannot: a tap anywhere on a row opens it, a long name is cut and the row stays one line, "Same payment?" fits a 320px phone in a wide font and its answers cannot be pressed through the row above them, the review view's buttons stay in view while its form scrolls, on a solid bar the form does not show through, and no field that Tab or focus reaches is left behind them (down to 320x568 and a phone on its side), its arrows fit the header beside a two-digit count and play their move to the end, a payment leaves and comes back by sliding what is under it, with a second press on the way landing on no other row, a double tap on "Never recommend…" neither answers its own question nor lands on the Undo that follows, and the money colours reach 4.5:1 in both themes.

`verify:review-return` runs in the same workflow, after it. It opens a payment from the full "To review" list and measures what jsdom cannot: the payment is the sheet on top, closing it (the cross or Escape) brings the list back at the same scroll place without moving the page behind, the list leaves the frame the payment does when the last payment is decided, by "Don't add", a save or after moving with the arrows, and never reads "All caught up" on its way out. Its invented server answers a save with the transaction it created and takes a moment over each read, as the real one does.

`verify:sheet-keyboard` runs in the same workflow too. It opens the payment sheet in each of its modes (adding one, editing one, adding several, an installment plan), and three other sheets with text fields (adding a category, starting a copy of a plan later, recording a reimbursement), on three phones with the window cut to what a keyboard leaves and the page marked as `useKeyboardOpen` marks it, and measures that the header with Close stays on screen, the focused field and its caption sit below it, no field shows above it, and the main button can be scrolled to. A headless browser draws no keyboard, so how iOS pans the screen under one is not measured.

`verify:offline-start` runs in CI as its own check (`.github/workflows/verify-offline-start.yml`, Chromium on Linux and WebKit on macOS) on a PR that touches the worker's configuration, the build or how files are loaded, and `verify:load-failures`, `verify:content-policy`, `verify:public-pages`, `verify:new-ledger` and `verify:delete-account` run after it in the same job. `npm run verify` also runs `scripts/check-service-worker.mjs` on the built worker, in a VM and with no browser: it fails a worker that does not precache the shell, that raises an error while it loads, that answers a navigation before the network does, that waits less than two seconds or more than ten for a network that says nothing, that gives a navigation made to sign in any limit at all, or that does not answer the app's second ask for a file (`?retry=`) from the copy it saved.

**Signing in against a stand-in.** The site `verify:offline-start` serves stands in for Cloudflare Access unless it is started with `startSite({ root, signIn: await startSignIn() })` (`scripts/offlineStart/signIn.mjs`), which makes it a host of the app's own sign-in. It then runs the server's own middleware and sign-in routes over an empty in-memory database, so a page test meets the same statuses, headers and cookies as on a deployed host, and a route added under `functions/api/auth/` or `functions/api/account/` is there without being named. Only Google and Apple are stood in for, by a page with "Sign in as" and "Cancel". The object it returns sets what a test needs: `person` (who is at that page), `sessionFor()` (a session with no trip), `endSessions()` and `loseSessions()` (the two marked 401s), `setFree()` (whether people may write), `setStarted()` (whether they have a ledger; without it everyone new is asked to start one), and `db`. Ten starts in a minute is the real limit there too, so a longer test calls `startSignIn()` afresh. `functions/api/auth/standInSite.integration.test.ts` compares it with the real routes. To use it by hand, `npm run build && SIGN_IN=1 npm run serve:demo-build`. The full stack with a test person is `npm run dev:local` ([SIGN-IN.md](./SIGN-IN.md#the-test-sign-in)).

`verify:goals-nav` prints one line per measurement and exits 1 with what it measured for any that fail. It serves on `CAPTURE_PORT` (5173 unless set, as `npm run capture:screenshots` does) and refuses to run if something already answers there, since it would be measuring someone else's code: `CAPTURE_PORT=5490 npm run verify:goals-nav`. Run it after changing `src/ui/tabs/goals/`, `SegmentedControl` or the app shell's header or bottom bar, since a unit test cannot see most of what those break. `verify:section-tabs` is run the same way (`CAPTURE_PORT=5490 npm run verify:section-tabs`, about a minute) after changing `SectionTabs`, the scroll padding in `theme.css`, or what sticks under the header in Transactions. CI runs neither, as each takes more than a minute there, so nothing but a run by hand notices when one stops matching the page. It does run `verify:goals-tabs` (Chromium), `verify:logo-press` and `verify:chart-tooltip` (both engines), as steps of the Goals browser check.

## How CI runs the checks

`.github/workflows/ci.yml` runs the checks as parallel jobs: lint, a static job (types, build, budgets), four test shards, and a gate that merges the shards' coverage and runs the two coverage checks below. The screenshot check for UI-facing PRs (CLAUDE.md, "PR screenshots") runs on its own in `.github/workflows/pr-screenshots.yml`, since its answer depends on the PR's description as well as its files, and an edit of the description re-runs it.

**When they run.** `verify.yml` calls `ci.yml` when a PR is opened, reopened or pushed to, and a newer push cancels a run still checking the commit before it. A title or description edit does not start it, since neither the code nor the base moved. A change of base branch does move the diff coverage baseline, so `verify-base-change.yml` calls `ci.yml` again then, joining Verify's concurrency group. Any other edit leaves a grey "Verify after a base change / ci" entry, skipped, in the PR's checks: that is expected and harmless, since it ran nothing and cancels nothing. `scripts/prWorkflows.test.ts` pins every trigger and every `if:` in these workflows, because a job skipped by its condition reads as passing on GitHub.

**A browser job that never started.** The WebKit jobs run on a Mac, the account runs few of them at once, and GitHub cancels a job that waited 15 minutes or more for a runner. That job ran no step (the API lists none for it), so nothing was tested, and the workflow's gate goes red for no reason in the change. `.github/workflows/retry-unstarted-jobs.yml` runs when one of the three browser workflows ends without success, and `scripts/retry-unstarted-jobs.mjs` re-runs the failed jobs only when every job that did not pass either ran no step or is a gate, the run is the newest of its workflow for its branch and repository (re-running an older one could cancel the newer, which shares its concurrency group), and it has been run fewer than three times: at most two automatic re-runs, possibly only one, since GitHub does not say that the end of a re-run it started with `GITHUB_TOKEN` starts this workflow again. Then it stays red. A job that ran a step and failed, a timeout part-way (the slow system install that hit the 20-minute limit counts) and a run replaced by a newer push are never re-run by it. The gates are untouched and run again with the re-run, so they still fail unless every engine passed. To see that it fired, open the run: it shows "Attempt #2" (and "Attempt #3" if the second fired), and the "Retry a browser job that never started" run in the Actions list carries a notice naming the job. It runs from `main`, so a change to it is only seen working after it merges.

**Installed packages.** Every job sets up through `.github/actions/setup-node-deps`, which restores `node_modules` from GitHub's cache when one was saved for the same `package.json`, lockfile, `.npmrc`, Node version and runner (image, operating system and processor), and runs `npm ci` and saves the result otherwise. `package.json` is in the key because a restore skips `npm ci`, and with it the check that `package.json` and the lockfile agree. Only an exact match is restored, so a PR that changes either file installs afresh on its first run and restores from then on. A PR reads the caches its base branch saved, so after a lockfile change lands on `main` the next PR's first run restores too. If a run fails in a way that smells of a broken install, bump the `v1` in the key to start over.

**Test shards.** `--shard=N/4` hands each job a quarter of the test files, dealt by `scripts/testSequencer.mjs` so the four take about the same time: heaviest first, each file goes to the shard with the least recorded time so far. Screen tests (the jsdom project) and node tests are dealt separately, so each shard gets a quarter of both: screen tests slow each other down on a shared runner far more than node tests do. The times are seconds per file on a GitHub runner, in `scripts/test-durations.json`. A file the list does not know, new or renamed, counts as the median and still runs; `scripts/testSequencer.test.ts` fails if any test file in the repository would land in no shard or in two. The list only goes stale in the sense that the shards drift apart, so refresh it when one test job in Verify takes clearly longer than the other three, from any recent green run:

```bash
gh run download <run-id> -p 'vitest-blob-*' -D .tmp/blobs
npm run test:durations -- .tmp/blobs
```

The coverage floors are checked once, by the gate, on all four shards merged. The gate runs after a failed job too, so the failure reaches it, and does not run when the whole run was cancelled, so a run that a newer one replaced lists its gate as cancelled, not failed.

**Time limits.** Each test has 15 s (`testTimeout` in `vitest.config.ts`) and each `findBy*` or `waitFor` 5 s (`src/test/setup.ts`), on a laptop and in CI alike: a shared runner has run single tests five to nine times slower than a laptop. A test that hangs fails after 15 s with "Test timed out in 15000ms" in that shard's log, and an element that never appears fails after 5 s with the screen printed. Give a test its own longer limit only when it does a lot of work on purpose (the sweeps and parity tests do), not to get past a slow runner.

**On a laptop.** `npm run verify` runs the same checks one after another, except the formatting check, lint and the type check, which run side by side (`scripts/side-by-side.mjs`): each one's output is printed whole when it ends, and the run fails naming every one that failed. Lint there keeps ESLint's cache (`npm run lint:cached`), so a second run with nothing changed takes seconds. The cache re-checks a file only when that file changes, while some rules read types from other files, so clear it with `rm -rf node_modules/.cache/eslint` after changing a type or export other files use, after switching branches or rebasing, or whenever lint passes locally and fails in CI. CI never uses it: `npm run lint:cached` drops the cache when `CI` or `GITHUB_ACTIONS` is set, and `ci.yml` runs plain `npm run lint` (`scripts/ciParity.test.ts` checks both).

## Coverage gate

Two separate checks, both run in CI (`.github/workflows/verify.yml`) on every PR:

1. **Global floor** — `vitest.config.ts`'s `coverage.thresholds`, measured with `coverage.include`
   covering every `src/**`, `functions/**` and `workers/**` file, tested or not — an
   untested file counts as 0%, it doesn't just vanish from the denominator. The
   vitest harness under `src/test/` is excluded, being the thing that runs the
   tests rather than anything that ships).
   These are loose on purpose: statements, branches, functions and lines are 95.6, 90.8,
   94.9 and 97.0 percent (2026-10-23) against floors of 88, 83, 87 and 90, so they catch
   the loss of a large share of the tests and not a slow slide. Raise them if the global
   number should be held more tightly. This check only catches the *overall* number
   regressing; it fails `npm run verify` locally too, since `verify` runs `test:coverage`.
2. **Diff coverage** — `scripts/check-diff-coverage.mjs` parses `coverage/lcov.info`
   plus `git diff --unified=0 <base>...HEAD` to compute what % of *this PR's
   added/changed* `.ts`/`.tsx` lines are covered, and fails below 90%
   (`DIFF_COVERAGE_THRESHOLD` env var to override). This is the real
   enforcement: it holds new code to a strict bar without demanding a
   back-fill of the entire pre-existing UI. CI passes `--base
   origin/<base branch>`, the live tip rather than the event's `base.sha`, which goes
   stale when another PR merges under this one; run it locally with `--base
   origin/main` (or any ref) after `npm run test:coverage` — use `origin/main`, not
   local `main`: every worktree in this repo branches straight off `origin/main` and
   never checks `main` itself out, so the local branch silently goes stale and
   `--base main` picks up other already-merged PRs as false "uncovered" diffs.
   The check also refuses an lcov file older than a changed source file, so a
   report left over from before your last edit cannot pass it: re-run
   `npm run test:coverage` when it says so.

Raising the global floor is welcome as coverage genuinely improves — bump the
numbers in `vitest.config.ts` to match, don't lower them to make a red build
green.

## Workflow: all changes go through a PR

`main` is not protected on GitHub, so a direct push is not blocked: the rule is a convention. Every
change (code, docs, config) must go through a pull request with the `verify` check passing. See
`AGENTS.md` in the repo root for the full PR workflow.

## Local parity tests

`src/domain/data/parseWorkbookCsv.parity.test.ts` compares the CSV importer with a spreadsheet export that is not in this repo. It runs only when `PARITY_TESTS=1` **and** `FINANCIAL_REVIEW_DIR` points at that export. CI sets neither, so it is skipped there.

`scripts/replay-series-match.ts` measures the match between captured pushes and monthly series (`src/domain/capture/seriesMatch.ts`) on a real ledger. It treats every row since a start date as a push carrying only its amount, date and account, and counts how often the match names the right series, offers a choice, names a wrong one, misses, or hints on a row that belongs to no series. It reads `transactions.json` from the folder in `SERIES_MATCH_REPLAY_DIR`, refuses a folder inside the repo, and writes its report there. Run it before and after changing a threshold in the match:

```bash
SERIES_MATCH_REPLAY_DIR=/path/outside/the/repo node_modules/.bin/tsx scripts/replay-series-match.ts 2026-01-01
```
