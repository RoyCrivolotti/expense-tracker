#!/usr/bin/env node
/**
 * Playwright check that the installed app opens without a network and shows the copy of the data it kept, and that the
 * update from the service worker it shipped with before cannot strand anyone. Chromium and WebKit, against the production build in `dist` (run
 * `npm run build` first), served the way Cloudflare Pages serves it (`offlineStart/site.mjs`).
 *
 * The unit tests and `check-service-worker.mjs` run the worker's code; only a browser installs one, updates one and
 * answers a navigation with it. Manual and in `verify-offline-start.yml`, like the other `verify:*` scripts. Exits 1 and
 * says what was observed if anything fails.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), ONLY=<parts of scenario function
 * names, comma-separated> to run those alone (`ONLY=silent,slow`). EARLIER_DIST=<build directory of an earlier commit>
 * also checks that what that build saved on the device opens with this one; without it that scenario is skipped.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, devices, webkit } from 'playwright'
import { tsImport } from 'tsx/esm/api'
import { deepDescription, NEWEST_DESCRIPTION, OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { buildNextSite } from './offlineStart/nextBuild.mjs'
import { buildPreviousSite } from './offlineStart/previousWorker.mjs'
import { startSignIn } from './offlineStart/signIn.mjs'
import { openingGone } from './openingGone.mjs'
import { startLogin, startSite } from './offlineStart/site.mjs'
import { buildSlowWorkerSite } from './offlineStart/slowWorker.mjs'
import { NOW, SETS, countsOn } from './verifyReviewCardData.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = process.env.DIST ?? join(ROOT, 'dist')
const EARLIER_DIST = process.env.EARLIER_DIST ?? null
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }
const ONLY = (process.env.ONLY ?? '').toLowerCase().split(',').filter(Boolean)

const { ACCESS_ANSWER_MS, LEDGER_ANSWER_MS } = await tsImport('#src/data/answerLimits.ts', import.meta.url)
const { NAVIGATION_ANSWER_SECONDS } = await tsImport('#src/sw/shellNavigation.ts', import.meta.url)
const { LOOK_GAP_MS } = await tsImport('#src/ui/hooks/lookForNewVersion.ts', import.meta.url)
/** What a browser and a runner add to a wait the app sets itself: a limit is met when the wait is no longer than it plus this. */
const SLACK_MS = 6_000

const failures = []

/** The first line of the floating notice that a sign-in has ended (`src/ui/access/signInEnded.ts`). */
const SIGN_IN_ENDED = 'Your sign-in has ended.'

/** A page that answers, and takes longer to than the worker waits before it gives a launch the shell. */
const PAGE_MS = (NAVIGATION_ANSWER_SECONDS + 1) * 1000

/** `detail` is only read when the check fails, and says what was observed instead. */
function check(
  where,
  what,
  ok,
  detail = '',
) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${where}: ${what}${ok ? '' : ` (${detail})`}`)
  if (!ok) failures.push(`${where}: ${what} (${detail})`)
}

async function until(
  condition,
  ms = 20_000,
) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await condition()) return true
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return false
}

/**
 * Waits until `read` gives the same answer for `ms`, and returns that answer, or the last one when it never stays. For a
 * page that is still moving: how long it takes to stop is the machine's doing, so no fixed wait is long enough.
 */
async function atRest(
  read,
  ms,
) {
  let last = await read()
  let since = Date.now()
  await until(async () => {
    const now = await read()
    if (JSON.stringify(now) !== JSON.stringify(last)) [last, since] = [now, Date.now()]
    return Date.now() - since >= ms
  })
  return last
}

/** Waits until nothing on the page is being animated: a notice that is coming in is not yet where it will be. */
const nothingMoves = (page) =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))

/** Waits until the worker is installed, active and controlling the page. */
async function controlled(page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
}

/** The paths in the precache. */
const precached = (page) =>
  page.evaluate(async () => {
    const paths = []
    for (const name of (await caches.keys()).filter((key) => key.startsWith('workbox-precache'))) {
      for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname)
    }
    return paths
  })

async function visit(
  page,
  origin,
  path,
  waitUntil = 'load',
) {
  try {
    const response = await page.goto(`${origin}${path}`, { timeout: 10_000, waitUntil })
    await page
      .locator('#root > *')
      .first()
      .waitFor({ timeout: 5_000 })
      .catch(() => undefined)
    return {
      ok: true,
      status: response?.status(),
      fromWorker: response?.fromServiceWorker(),
      title: await page.title(),
      rendered: await page.locator('#root > *').count(),
    }
  } catch (error) {
    return { ok: false, error: String(error).split('\n')[0] }
  }
}

const opens = (r) => r.ok && r.status === 200 && r.fromWorker === true && r.title === 'Keel' && r.rendered > 0

/** The device loses its network: the server refuses connections, and where the browser can say so, it is offline. */
async function goOffline(
  site,
  context,
  engine,
) {
  await site.takeDown()
  if (engine === 'chromium') await context.setOffline(true)
}

async function comeBack(
  site,
  context,
  engine,
) {
  if (engine === 'chromium') await context.setOffline(false)
  await site.bringUp()
}

/**
 * With no network, each path opens the app from the worker, and no script or style the app asks for on the way fails.
 * Leaving a page ends the requests it has not finished, and those fail with no file missing, so a request counts as
 * failed only when the page that made it was still the one on screen. The ones this check cut off by moving on are
 * each asked for again from the last page, where nothing ends the request: a file the worker does not hold fails there
 * every time.
 */
async function opensOffline(
  where,
  page,
  origin,
  paths,
) {
  const asked = new Set()
  const stayed = []
  const failed = []
  const asset = (request) => {
    const { pathname } = new URL(request.url())
    return pathname.startsWith('/assets/') ? pathname : null
  }
  // Which visit each request was made in: one that fails in the visit it was made in was not cut off by the next.
  let visitNow = 0
  const madeIn = new Map()
  const onRequest = (request) => {
    if (!asset(request)) return
    asked.add(asset(request))
    madeIn.set(request, visitNow)
  }
  const onFailed = (request) => {
    if (!asset(request)) return
    const how = `${asset(request)}: ${request.failure()?.errorText}`
    ;(madeIn.get(request) === visitNow ? stayed : failed).push(how)
  }
  page.on('request', onRequest)
  page.on('requestfailed', onFailed)
  for (const path of paths) {
    visitNow += 1
    const result = await visit(page, origin, path)
    check(where, `offline, ${path} opens the app from the worker`, opens(result), JSON.stringify(result))
  }
  page.off('request', onRequest)
  page.off('requestfailed', onFailed)
  const unanswered = await page
    .evaluate(
      (files) =>
        Promise.all(
          files.map((file) =>
            fetch(file).then(
              (response) => (response.ok ? '' : `${file}: answered ${response.status}`),
              (error) => `${file}: ${error.message}`,
            ),
          ),
        ),
      [...asked],
    )
    .then(
      (answers) => answers.filter(Boolean),
      (error) => [`the last page could not ask: ${String(error).split('\n')[0]}`],
    )
  check(
    where,
    'offline, no script or style failed on a page that was not being left',
    stayed.length === 0,
    stayed.join(', '),
  )
  check(
    where,
    'offline, the worker answers every script and style the app asked for',
    asked.size > 0 && unanswered.length === 0,
    `${asked.size} asked for; not answered: ${unanswered.join(', ') || 'none'}; cut off on the way: ${failed.join(', ') || 'none'}`,
  )
}

async function launchNetworkFirst(
  where,
  page,
  site,
  path,
) {
  const mark = site.state.requests.length
  await visit(page, site.origin, path)
  const asked = site.state.requests.slice(mark).map((request) => request.path)
  check(
    where,
    `online, ${path} reaches the server (the network answers first)`,
    asked.includes(path.split('?')[0]),
    asked.join(', '),
  )
}

/** The app is visited once, so that its worker installs, and then there is no network. */
async function firstVisitThenNoNetwork(
  browser,
  engine,
) {
  const where = `${engine}, first visit then no network`
  const site = await startSite({ root: DIST })
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    check(
      where,
      'the shell is precached',
      (await precached(page)).includes('/index.html'),
      (await precached(page)).join(', '),
    )
    await launchNetworkFirst(where, page, site, '/')
    await launchNetworkFirst(where, page, site, '/settings?tab=data')

    await goOffline(site, context, engine)
    await opensOffline(where, page, site.origin, ['/', '/settings', '/goals?range=12m', '/access/admin', '/index.html'])
    // One letter from each of the font's two files: the second is asked for only when a page has a character from it.
    const faces = await page.evaluate(() =>
      document.fonts.load('16px Manrope', 'ał').then(
        (loaded) => loaded.filter((face) => face.status === 'loaded').length,
        (error) => String(error),
      ),
    )
    check(where, "offline, both files of the app's font load", faces === 2, `${faces} loaded`)
    const setIn = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
    check(where, "offline, the page is set in the app's font", /^["']?Manrope\b/.test(setIn), setIn)
    for (const path of ['/api/expenses/attachments/7', '/cdn-cgi/access/logout']) {
      const result = await visit(page, site.origin, path)
      check(where, `offline, ${path} is an error and not the shell`, !result.ok, JSON.stringify(result))
    }

    await comeBack(site, context, engine)
    await launchNetworkFirst(where, page, site, '/')
  } finally {
    await context.close()
    await site.close()
  }
}

/** The keys of the copies the app has kept in the browser's database. */
const savedKeys = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('expense-tracker-offline', 1)
        open.onerror = () => resolve([])
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('snapshots')) return resolve([])
          const keys = db.transaction('snapshots').objectStore('snapshots').getAllKeys()
          keys.onsuccess = () => resolve(keys.result)
          keys.onerror = () => resolve([])
        }
      }),
  )

/** The API the app reads, answered as a signed-in person with a small ledger, or one with `more` rows in its month. */
function serveApi(
  site,
  more = 0,
) {
  const dataset = demoDataset(new Date(), more)
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, dataset)
}

/**
 * The app is opened with a network, as the person does, so that it keeps a copy of their data, and then the network is
 * gone. The launch opens the app on the copy, for the person it names, and says that it is saved data that cannot be
 * changed. The access check cannot answer, which is what used to end the launch on the connection screen.
 */
async function savedCopyWithNoNetwork(
  browser,
  engine,
) {
  const where = `${engine}, a saved copy then no network`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const context = await browser.newContext()
  const page = await context.newPage()
  const shown = (text) =>
    page
      .getByText(text)
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      )
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    check(
      where,
      'online, the app shows the data',
      await shown(NEWEST_DESCRIPTION),
      await page.locator('body').innerText(),
    )
    check(where, 'online, there is no saved-data notice', (await page.getByText('Viewing saved data').count()) === 0)
    const kept = `ledger:${OWNER}`
    check(
      where,
      `online, the app keeps its copy (${kept})`,
      await until(async () => (await savedKeys(page)).includes(kept), 5_000),
      (await savedKeys(page)).join(', '),
    )
    const asked = site.state.requests.map((request) => request.path)
    check(
      where,
      'online, it read the data in parts and never as one dataset',
      asked.includes('/api/expenses/reference') && !asked.includes('/api/expenses'),
      asked.filter((path) => path.startsWith('/api/')).join(', '),
    )

    await goOffline(site, context, engine)
    const result = await visit(page, site.origin, '/')
    check(
      where,
      'offline, the launch is answered by the worker',
      result.ok && result.fromWorker === true,
      JSON.stringify(result),
    )
    check(
      where,
      'offline, the saved copy shows',
      await shown(NEWEST_DESCRIPTION),
      await page.locator('body').innerText(),
    )
    // WebKit is not set offline (see `goOffline`), so there the banner words the same fact for a server that does not answer.
    check(
      where,
      'and says it is saved data, with editing off until there is a connection',
      await shown(/Editing is disabled until/),
      await page.locator('body').innerText(),
    )
    check(
      where,
      'and it is not the connection screen',
      (await page.getByText('Can\u2019t reach the server').count()) === 0,
    )
    check(where, 'and nothing says the sign-in has ended', !(await says(page, SIGN_IN_ENDED)))
    check(
      where,
      'and nothing can be added',
      (await page.getByRole('button', { name: 'Add transaction' }).count()) === 0,
    )

    await comeBack(site, context, engine)
    await page.reload()
    // The copy shows first and the server's rows replace it, so the data is there before it can be changed.
    check(
      where,
      'back online, the data is live again and editable',
      (await shown(NEWEST_DESCRIPTION)) && (await until(() => canAdd(page), 10_000)),
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

const canAdd = async (page) => (await page.getByRole('button', { name: 'Add transaction' }).count()) > 0
const says = async (
  page,
  text,
  exact = false,
) => (await page.getByText(text, { exact }).count()) > 0

/** A page of the app that has been opened with a connection as `OWNER`, so the worker is installed and the copy kept. */
async function visited(
  browser,
  site,
) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(`${site.origin}/`)
  await controlled(page)
  await page.getByText(NEWEST_DESCRIPTION).first().waitFor({ timeout: 10_000 })
  await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 5_000)
  await until(() => canAdd(page), 10_000)
  return { context, page }
}

/** Empties the browser's database, for a device that has the worker and no copy. */
const forgetCopies = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('expense-tracker-offline', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('snapshots', 'readwrite')
          tx.objectStore('snapshots').clear()
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        }
      }),
  )

/**
 * Starts a launch and returns at once: the navigation is not waited for, since the server may be saying nothing. The
 * page is blanked first, as a launch starts from nothing: a browser goes on showing the page it has until the next one
 * answers, and what that page says is not what the launch shows.
 */
async function launch(
  page,
  origin,
) {
  await page.goto('about:blank')
  const startedAt = Date.now()
  void page.goto(`${origin}/`, { timeout: 60_000 }).catch(() => undefined)
  return { tookMs: () => Date.now() - startedAt }
}

/**
 * A connection that takes every request and never answers, which no browser reports as offline. The worker stops
 * waiting for the page and answers with the shell, the app stops waiting to hear who is signed in and opens on the
 * copy, and what the server says when it does answer still brings the app up to date.
 */
async function silentNetworkWithCopy(
  browser,
  engine,
) {
  const where = `${engine}, a network that takes requests and never answers, with a saved copy`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  try {
    const release = site.hold()
    const started = await launch(page, site.origin)
    const limit = NAVIGATION_ANSWER_SECONDS * 1000 + ACCESS_ANSWER_MS
    const opened = await until(() => says(page, NEWEST_DESCRIPTION), limit + SLACK_MS)
    check(
      where,
      `the launch opens on the copy within the two limits (${limit} ms)`,
      opened,
      await page.locator('body').innerText(),
    )
    check(
      where,
      'and not before the worker has given the network its time',
      started.tookMs() >= NAVIGATION_ANSWER_SECONDS * 1000,
      `${started.tookMs()} ms`,
    )
    check(where, 'it says it is saved data', await until(() => says(page, 'Showing saved data'), 5_000))
    check(where, 'and not that the sign-in has ended, which no answer cannot tell', !(await says(page, SIGN_IN_ENDED)))
    check(where, 'and nothing can be added', !(await canAdd(page)))

    release()
    check(
      where,
      'when the server answers after all, the app is live and editable where it is',
      await until(() => canAdd(page), 15_000),
      await page.locator('body').innerText(),
    )
    check(where, 'and the notice is gone', await until(async () => !(await says(page, 'Showing saved data')), 5_000))
  } finally {
    await context.close()
    await site.close()
  }
}

/** The same connection on a device with no copy: the loading screen has a way out, and a late answer still opens the app. */
async function silentNetworkWithoutCopy(
  browser,
  engine,
) {
  const where = `${engine}, a network that takes requests and never answers, with no copy`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  try {
    await forgetCopies(page)
    const release = site.hold()
    await launch(page, site.origin)
    const limit = NAVIGATION_ANSWER_SECONDS * 1000 + ACCESS_ANSWER_MS
    check(
      where,
      `the launch ends on the connection screen within the two limits (${limit} ms)`,
      await until(() => says(page, 'Can\u2019t reach the server'), limit + SLACK_MS),
      await page.locator('body').innerText(),
    )
    check(where, 'and offers Try again', (await page.getByRole('button', { name: 'Try again' }).count()) > 0)
    check(where, 'and shows no data', !(await says(page, NEWEST_DESCRIPTION)))

    release()
    check(
      where,
      'when the server answers after all, the app opens',
      (await until(() => says(page, NEWEST_DESCRIPTION), 15_000)) && (await until(() => canAdd(page), 10_000)),
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** Presses Try again whenever it is offered, until `opened` or `ms` have passed. Says how many times it pressed. */
async function pressingTryAgain(
  page,
  opened,
  ms,
  afterPress = async () => undefined,
) {
  const again = page.getByRole('button', { name: 'Try again' })
  const end = Date.now() + ms
  let presses = 0
  while (Date.now() < end) {
    if (await opened()) return { opened: true, presses }
    if ((await again.count()) > 0) {
      await again.first().click()
      presses += 1
      await afterPress()
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return { opened: false, presses }
}

/**
 * Try again never makes the wait longer than leaving the screen alone. With no copy, and a server that takes longer
 * than a limit to answer, the person who presses it each time it is offered gets in when the first request is
 * answered: that request is waited for again, no second one is made, and the screen says it is waiting.
 */
async function tryAgainWaits(
  browser,
  engine,
) {
  const where = `${engine}, Try again pressed whenever it is offered, with no copy`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  const asked = (path) => site.state.requests.filter((request) => request.path === path).length
  /** Opens the app with `path` answered only after `takesMs`, pressing Try again meanwhile. */
  const slowStart = async (
    path,
    takesMs,
    afterPress,
  ) => {
    await forgetCopies(page)
    const before = asked(path)
    const release = site.hold(path)
    const answer = setTimeout(release, takesMs)
    const started = Date.now()
    await page.reload()
    const result = await pressingTryAgain(page, () => canAdd(page), takesMs + SLACK_MS, afterPress)
    clearTimeout(answer)
    release()
    return { ...result, tookMs: Date.now() - started, requests: asked(path) - before }
  }
  const detail = (result) => JSON.stringify(result)
  try {
    const STATUS_MS = ACCESS_ANSWER_MS + 2_000
    const status = await slowStart('/api/access/status', STATUS_MS)
    check(
      where,
      `an access check that takes ${STATUS_MS} ms: Try again is offered, and the app opens when that check is answered`,
      status.opened && status.presses > 0 && status.tookMs < STATUS_MS + SLACK_MS,
      detail(status),
    )
    check(where, 'and the server was asked who is signed in once', status.requests === 1, detail(status))

    const LEDGER_MS = LEDGER_ANSWER_MS + 3_000
    let saidWaiting = 0
    const ledger = await slowStart('/api/expenses/reference', LEDGER_MS, async () => {
      if (await says(page, 'Loading expenses')) saidWaiting += 1
    })
    check(
      where,
      `a ledger that takes ${LEDGER_MS} ms: Try again is offered, and the app opens when that read is answered`,
      ledger.opened && ledger.presses > 0 && ledger.tookMs < LEDGER_MS + SLACK_MS,
      detail(ledger),
    )
    check(where, 'and the ledger was read once', ledger.requests === 1, detail(ledger))
    check(
      where,
      'and each press shows the loading screen',
      saidWaiting === ledger.presses,
      `${saidWaiting} of ${ledger.presses}`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/**
 * The server says who is signed in and is then slow with the ledger. The copy shows at once, with nothing that can be
 * changed and no word about the server yet; past the limit it says the server could not be reached; and the answer,
 * when it comes, makes the app live.
 */
async function slowLedgerWithCopy(
  browser,
  engine,
) {
  const where = `${engine}, a server that is slow with the ledger, with a saved copy`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  try {
    const release = site.hold('/api/expenses/reference')
    await page.reload()
    check(
      where,
      'the copy shows long before the limit',
      await until(() => says(page, NEWEST_DESCRIPTION), LEDGER_ANSWER_MS / 2),
      await page.locator('body').innerText(),
    )
    check(where, 'with nothing to change', !(await canAdd(page)))
    check(where, 'and no word about the server yet', !(await says(page, 'Showing saved data')))
    check(where, 'and the refresh button busy', await page.getByRole('button', { name: 'Refresh data' }).isDisabled())
    check(
      where,
      `past the limit (${LEDGER_ANSWER_MS} ms) it says the server could not be reached`,
      await until(() => says(page, 'Showing saved data'), LEDGER_ANSWER_MS + SLACK_MS),
      await page.locator('body').innerText(),
    )
    check(where, 'still with nothing to change', !(await canAdd(page)))

    release()
    check(
      where,
      'when the server answers after all, the app is live and editable',
      await until(() => canAdd(page), 15_000),
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/**
 * A person reading down a long list on the copy when the server's rows replace it. A screen that can change things
 * shows more above the list than one that cannot, and the list itself is read anew, so without care the row being
 * read would leave the screen. It stays where it is, and what was typed in the search box is still there.
 *
 * The search box keeps the focus, and that is the hard case in WebKit, which scrolls the page to a focused field when
 * the field changes size, as this one does when Select appears beside it. The app puts the reader back, and on a slow
 * device it used not to: one run keeps the page busy just after it goes live, which is what a slow device is.
 *
 * The pages come after that, one at a time, and on a phone's connection they come later than the app holds the place for.
 * One run has the server take a while over each: the list must take them in without being built anew.
 *
 * In the last the server does not answer until the app has said that it shows saved data. That banner folds in above the
 * list with the reader already down it.
 */
async function readerKeepsPlace(
  browser,
  engine,
) {
  // A list the server gives in one page, and one that takes three, with the reader past the first two.
  await readerKeepsPlaceIn(browser, engine, { rows: 60, down: 30 })
  await readerKeepsPlaceIn(browser, engine, { rows: 260, down: 203 })
  await readerKeepsPlaceIn(browser, engine, { rows: 260, down: 203, busyMs: 600 })
  await readerKeepsPlaceIn(browser, engine, { rows: 260, down: 203, pageMs: 400 })
  await readerKeepsPlaceIn(browser, engine, { rows: 60, down: 30, untilTold: true })
}

/**
 * Keeps the page busy for `ms`, once, straight after the app has drawn itself as live (the Select button is what a
 * live Transactions tab gains). Nothing else can run in that time: no frame is drawn and no timer fires.
 */
const busyAfterGoingLive = (
  page,
  ms,
) =>
  page.evaluate((ms) => {
    const watch = new MutationObserver((records) => {
      const live = records.some((record) =>
        [...record.addedNodes].some((node) => node.nodeName === 'BUTTON' && node.textContent === 'Select'),
      )
      if (!live) return
      watch.disconnect()
      const until = performance.now() + ms
      while (performance.now() < until);
    })
    watch.observe(document.body, { childList: true, subtree: true })
  }, ms)

async function readerKeepsPlaceIn(
  browser,
  engine,
  { rows, down, busyMs = 0, pageMs = 0, untilTold = false },
) {
  const device =
    (busyMs ? `, on a device busy for ${busyMs} ms as they do` : '') +
    (pageMs ? `, each page of them taking ${pageMs} ms` : '') +
    (untilTold ? ', after the banner has said so' : '')
  const where = `${engine}, a reader ${down} rows down a list of ${rows} when the server's rows replace the copy${device}`
  const site = await startSite({ root: DIST })
  serveApi(site, rows)
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
  const page = await context.newPage()
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 10_000)
    await until(() => canAdd(page), 10_000)

    const release = site.hold('/api/expenses/reference')
    await page.reload()
    await page.getByRole('button', { name: 'Transactions' }).first().click()
    const search = page.getByPlaceholder(/Description, notes or amount/)
    await search.fill('corner')
    const row = page.getByText(deepDescription(down), { exact: true }).first()
    await row.scrollIntoViewIfNeeded()
    const scrolled = () => page.evaluate(() => window.scrollY)
    const from = await scrolled()
    await page.mouse.move(180, 400)
    await page.mouse.wheel(0, 150)
    // On a busy machine the wheel moves the page some time after it was turned, and the place is not to be read before.
    await until(async () => (await scrolled()) >= from + 150, 5_000)
    // A row that is no longer on the page has no place, and is not waited for. Read in one step inside the page: the
    // list is drawn again as the server's rows come, and a row found in one step from here can be gone by the next.
    const place = () =>
      page.evaluate((words) => {
        const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        let top
        for (let text = texts.nextNode(); text && top === undefined; text = texts.nextNode()) {
          if (text.textContent.trim() === words) top = text.parentElement.getBoundingClientRect().y
        }
        return { top, scrolled: window.scrollY }
      }, deepDescription(down))
    const before = await atRest(place, 500)
    check(
      where,
      'the reader is down the list, on the copy',
      before.scrolled > 500 && !(await canAdd(page)),
      JSON.stringify(before),
    )

    /** The place is read once it has been the same for `ms`. */
    const stays = async (
      what,
      ms,
    ) => {
      const after = await atRest(place, ms)
      check(
        where,
        what,
        before.top !== undefined && after.top !== undefined && Math.abs(after.top - before.top) <= 4,
        `${JSON.stringify(before)} then ${JSON.stringify(after)}`,
      )
    }
    if (untilTold) {
      const told = await until(() => says(page, 'Showing saved data'), LEDGER_ANSWER_MS + SLACK_MS)
      check(where, 'the banner comes', told)
      // Longer than it takes to fold in, and than the moment the place is held for.
      await stays('the row being read has not moved for the banner', 1_000)
    }

    if (busyMs) await busyAfterGoingLive(page, busyMs)
    const LIST = '/api/expenses/transactions/list'
    if (pageMs) site.slow(LIST, pageMs)
    const askedBefore = site.state.requests.length
    release()
    await until(() => canAdd(page), 15_000)
    // The rows added and the newest one, whose words the search matches too, a hundred to a page.
    const pages = Math.ceil((rows + 1) / 100)
    const asked = () => site.state.requests.slice(askedBefore).filter((request) => request.path === LIST).length
    check(where, 'the list reads its pages', await until(() => asked() >= pages, 15_000), `${asked()} of ${pages}`)
    // The last page is on its way: longer than it takes to come, and than the moment the place is held for.
    await stays('the row being read is where it was, to within a few pixels', 1_500 + pageMs)
    check(where, 'and what was typed in the search box is still there', (await search.inputValue()) === 'corner')
  } finally {
    await context.close()
    await site.close()
  }
}

/** How many times the page is left with two decisions held. Without the worker’s route about half of them lose one or both. */
const LEAVES = 12

/** The app with payments to review of which two can be decided at once, "Yes, same" and "Mark". */
async function siteWithTwoDecisions() {
  const site = await startSite({ root: DIST })
  const dataset = demoDataset(new Date(NOW))
  const card = { ...dataset.accounts[0], kind: 'credit', settlement: 'statement' }
  dataset.accounts.push(...[2, 3, 4, 5].map((id) => ({ ...card, id, name: `Card ${id}` })))
  dataset.categories.push(...[2, 3, 4, 5, 6].map((id) => ({ ...dataset.categories[0], id, name: `Category ${id}` })))
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, dataset)
  const waiting = SETS.undo()
  const dueCount = waiting.filter((payment) => countsOn(payment, NOW.slice(0, 10))).length
  const list = { recommendations: waiting, next: null, openCount: waiting.length, dueCount }
  site.state.api.set('/api/recommendations', list)
  for (const { id } of waiting)
    for (const decision of ['same', 'card-bill'])
      site.state.api.set(`/api/recommendations/${id}/${decision}`, { ok: true })
  return site
}

/**
 * Two decisions on the To review card wait out their Undo, and the page is reloaded, or left for another address: both
 * reach the server, in order. Counted at the server, with the worker installed and nothing between the page and it. A
 * request that a test stands in for (`page.route`) is answered by the test's own process, and one sent by a page that
 * is going away is lost there now and then, whatever the app does.
 */
async function decisionsHeldAsThePageGoes(
  browser,
  engine,
) {
  const where = `${engine}, two decisions held as the page goes`
  const site = await siteWithTwoDecisions()
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
  const page = await context.newPage()
  try {
    await context.clock.install({ time: new Date(NOW) })
    await page.addInitScript(() => localStorage.setItem('exp-review-card', 'open'))
    await page.goto(`${site.origin}/`)
    await controlled(page)
    for (const [how, leave] of [
      ['reloaded', () => page.reload()],
      ['left for another address', () => page.goto('about:blank')],
    ]) {
      const seen = []
      for (let i = 0; i < LEAVES; i++) {
        await page.goto(`${site.origin}/`)
        await openingGone(page)
        await page.getByRole('button', { name: /^Yes, same/ }).click()
        await page.getByRole('button', { name: /^Mark / }).click()
        const before = site.state.requests.length
        const sent = () =>
          site.state.requests
            .slice(before)
            .flatMap(({ path }) => /^\/api\/recommendations\/[^/]+\/([^/]+)$/.exec(path)?.[1] ?? [])
        await leave()
        await until(() => sent().length >= 2, 2_000)
        seen.push(sent().join(', ') || 'nothing')
      }
      check(
        where,
        `${how} ${LEAVES} times, both reach the server every time`,
        seen.every((sent) => sent.split(', ').sort().join() === 'card-bill,same'),
        seen.join(' | '),
      )
    }
  } finally {
    await context.close()
    await site.close()
  }
}

/** Another person is signed in on a device that holds the first one's copy: it is never on screen, and it is removed. */
async function someoneElsesCopy(
  browser,
  engine,
) {
  const where = `${engine}, another person signed in over a saved copy`
  const OTHER = 'someone-else@example.com'
  const site = await startSite({ root: DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  try {
    site.state.api.set('/api/access/status', { status: 'allowed', email: OTHER })
    const release = site.hold('/api/expenses/reference')
    await page.reload()
    let seen = false
    await until(async () => {
      seen ||= await says(page, NEWEST_DESCRIPTION)
      return false
    }, 3_000)
    check(where, 'the copy is not shown while the server is read', !seen)
    check(
      where,
      'and it is removed',
      await until(async () => !(await savedKeys(page)).includes(`ledger:${OWNER}`), 5_000),
      (await savedKeys(page)).join(', '),
    )
    release()
    check(
      where,
      'the app opens for the person signed in, and keeps their copy',
      (await until(() => canAdd(page), 15_000)) &&
        (await until(async () => (await savedKeys(page)).join() === `ledger:${OTHER}`, 5_000)),
      (await savedKeys(page)).join(', '),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** A server that refuses the person takes the copy off the device; one that only fails leaves it. */
async function refusedOrFailing(
  browser,
  engine,
) {
  const where = `${engine}, a server that refuses, or fails, over a saved copy`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  const kept = async () => (await savedKeys(page)).includes(`ledger:${OWNER}`)
  try {
    site.state.failing.set('/api/expenses/reference', 503)
    await page.reload()
    check(
      where,
      'a 503 for the ledger leaves the app on the copy, and says so',
      (await until(() => says(page, NEWEST_DESCRIPTION), 10_000)) &&
        (await until(() => says(page, 'Showing saved data'), 10_000)),
      await page.locator('body').innerText(),
    )
    check(where, 'and the copy is kept', await kept(), (await savedKeys(page)).join(', '))
    check(where, 'and nothing says the sign-in has ended', !(await says(page, SIGN_IN_ENDED)))

    site.state.failing.set('/api/expenses/reference', 403)
    await page.reload()
    check(
      where,
      'a 403 for the ledger takes the copy off the device',
      await until(async () => !(await kept()), 10_000),
      (await savedKeys(page)).join(', '),
    )
    check(where, 'and off the screen', !(await says(page, NEWEST_DESCRIPTION)), await page.locator('body').innerText())
  } finally {
    await context.close()
    await site.close()
  }
}

/** Leaves the browser's database holding one record: the copy of the whole dataset that builds before this one kept. */
const keepOnlyTheOlderCopy = (
  page,
  owner,
) =>
  page.evaluate(
    (owner) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('expense-tracker-offline', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('snapshots', 'readwrite')
          tx.objectStore('snapshots').clear()
          tx.objectStore('snapshots').put({ key: 'latest', version: 9, owner, savedAt: new Date().toISOString() })
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        }
      }),
    owner,
  )

/**
 * A device whose only copy is the one an older build kept of the whole dataset, which the app can no longer open. With
 * no network the launch ends on the connection screen and not on an app with nothing to show, and the next visit with a
 * network replaces that copy with the ledger's.
 */
async function olderCopyWithNoNetwork(
  browser,
  engine,
) {
  const where = `${engine}, only an older build's copy then no network`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const context = await browser.newContext()
  const page = await context.newPage()
  const shown = (text) =>
    page
      .getByText(text)
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      )
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    check(
      where,
      'online, the app shows the data and keeps the ledger\u2019s copy',
      (await shown(NEWEST_DESCRIPTION)) &&
        (await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 5_000)),
      (await savedKeys(page)).join(', '),
    )
    await keepOnlyTheOlderCopy(page, OWNER)
    check(where, 'the device holds only the older copy', (await savedKeys(page)).join() === 'latest')

    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    // WebKit is not set offline (see `goOffline`), so there the screen is the one for a server that does not answer.
    check(
      where,
      'offline, the launch ends on the connection screen',
      await shown(engine === 'chromium' ? 'You\u2019re offline' : 'Can\u2019t reach the server'),
      await page.locator('body').innerText(),
    )
    check(where, 'and shows no data', (await page.getByText(NEWEST_DESCRIPTION).count()) === 0)
    check(where, 'and offers Try again', (await page.getByRole('button', { name: 'Try again' }).count()) > 0)
    if (engine !== 'chromium')
      check(where, 'and offers Sign in', (await page.getByRole('button', { name: 'Sign in' }).count()) > 0)

    await comeBack(site, context, engine)
    await page.reload()
    check(where, 'back online, the app opens', await shown(NEWEST_DESCRIPTION), await page.locator('body').innerText())
    check(
      where,
      'and the older copy is replaced by the ledger\u2019s',
      await until(async () => (await savedKeys(page)).join() === `ledger:${OWNER}`, 5_000),
      (await savedKeys(page)).join(', '),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** The worker that is deployed now, installed in a page that is then served the new build. */
async function installPrevious(
  browser,
  site,
  dir,
) {
  site.state.root = await buildPreviousSite(dir)
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(`${site.origin}/`)
  await controlled(page)
  return { context, page }
}

/** What a page reading its precache says while it is being replaced by a reload, in either engine. */
const REPLACED = /Execution context was destroyed|has been closed|navigation/i

/** The paths in the precache, or undefined while a reload is replacing the page, which is not an answer. Anything else throws. */
async function precachedUnlessReloading(page) {
  try {
    return await precached(page)
  } catch (error) {
    if (REPLACED.test(String(error))) return undefined
    throw error
  }
}

const isUpdated = (paths) => paths.includes('/index.html') && !paths.includes('/assets/app-previous.js')

/**
 * Counts the documents the page has loaded. With `registerType: 'autoUpdate'` the app reloads itself once the new
 * worker has activated, which is after it has filled the precache, so a page that has the new precache is about to be
 * replaced and anything evaluated in it then fails with "Execution context was destroyed". `load` fires once for each
 * document, never for pushState, replaceState or a hash change, which `framenavigated` also reports.
 */
function countLoads(page) {
  const loads = { count: 0 }
  page.on('load', () => {
    loads.count += 1
  })
  return loads
}

/**
 * Waits for the update to land: the reload the app makes into the new worker, and then the precache it left. `from` is
 * the number of loads before the step that started the update and `documents` how many it makes (the reload, and the
 * visit that comes before it). A marker on the old document would not do for a step that begins with a visit: the
 * reload can come before the marker is set on the document the visit loaded. The paths are read once, in the page the
 * reload made, so nothing reads a page that is about to go.
 */
async function updateLanded(
  page,
  loads,
  from,
  documents,
) {
  const reloaded = await until(() => loads.count >= from + documents)
  let paths = []
  const replaced = await until(async () => {
    paths = (await precachedUnlessReloading(page)) ?? []
    return isUpdated(paths)
  })
  return { reloaded, replaced, paths }
}

/** The registered worker is asked to look for a new script, as the browser does on a navigation. */
const checkForUpdate = (page) =>
  page
    .evaluate(() => navigator.serviceWorker.getRegistration().then((registration) => registration?.update()))
    .catch(() => undefined)

async function updateFromDeployed(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, the update from the deployed worker`
  const site = await startSite({ root: DIST })
  const { context, page } = await installPrevious(browser, site, join(tmp, `previous-${engine}`))
  const loads = countLoads(page)
  try {
    check(
      where,
      'the deployed worker precaches no shell',
      !(await precached(page)).includes('/index.html'),
      (await precached(page)).join(', '),
    )
    await goOffline(site, context, engine)
    const before = await visit(page, site.origin, '/')
    check(
      where,
      'and it cannot open the app offline (the defect the update is for)',
      !before.ok,
      JSON.stringify(before),
    )
    await comeBack(site, context, engine)

    site.state.root = DIST
    const from = loads.count
    await visit(page, site.origin, '/')
    await checkForUpdate(page)
    const landed = await updateLanded(page, loads, from, 2)
    check(where, 'the page reloads into the new worker', landed.reloaded, `${loads.count - from} documents loaded`)
    check(
      where,
      'the new worker replaces it: shell precached, its own entries gone',
      landed.replaced,
      landed.paths.join(', '),
    )
    await controlled(page)
    await goOffline(site, context, engine)
    await opensOffline(where, page, site.origin, ['/', '/settings'])
  } finally {
    await context.close()
    await site.close()
  }
}

/**
 * The browser's own update check finds the new worker before the page's registration has come back, as it does on a
 * launch when `register()` is slow: the worker installs and takes the page over without the page being told, so the
 * reload that hangs off Workbox's `activated` event never comes. `register()` is answered late here, in this page only,
 * to make that order certain instead of a race.
 */
async function updateBeforeRegistration(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, an update found before the page registers`
  const site = await startSite({ root: DIST })
  const { context, page } = await installPrevious(browser, site, join(tmp, `previous-early-${engine}`))
  const loads = countLoads(page)
  try {
    await context.addInitScript((delay) => {
      const container = navigator.serviceWorker
      const register = container.register.bind(container)
      container.register = (...args) =>
        register(...args).then(
          (registration) => new Promise((resolve) => setTimeout(() => resolve(registration), delay)),
        )
    }, 1_500)
    site.state.root = DIST
    const from = loads.count
    await visit(page, site.origin, '/')
    await checkForUpdate(page)
    const landed = await updateLanded(page, loads, from, 2)
    check(where, 'the page reloads into the new worker', landed.reloaded, `${loads.count - from} documents loaded`)
    check(
      where,
      'the new worker replaces it: shell precached, its own entries gone',
      landed.replaced,
      landed.paths.join(', '),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** A deploy whose shell cannot be fetched leaves the worker that is installed in place, and the next deploy installs. */
async function updateThatCannotInstall(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, an update that cannot install`
  const site = await startSite({ root: DIST })
  const { context, page } = await installPrevious(browser, site, join(tmp, `previous-fails-${engine}`))
  const loads = countLoads(page)
  try {
    site.state.root = DIST
    site.state.failing.set('/index.html', 500)
    await visit(page, site.origin, '/')
    await checkForUpdate(page)
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    const paths = await precached(page)
    check(
      where,
      'the installed worker keeps its precache',
      paths.includes('/assets/app-previous.js') && !paths.includes('/index.html'),
      paths.join(', '),
    )
    const state = await page.evaluate(() =>
      navigator.serviceWorker.getRegistration().then((r) => ({
        active: r?.active?.state,
        waiting: Boolean(r?.waiting),
        controlled: Boolean(navigator.serviceWorker.controller),
      })),
    )
    check(
      where,
      'and is still the active worker, with nothing waiting',
      state.active === 'activated' && !state.waiting && state.controlled,
      JSON.stringify(state),
    )
    const online = await visit(page, site.origin, '/settings')
    check(
      where,
      'the app still opens while the network works',
      online.ok && online.status === 200 && online.title === 'Keel',
      JSON.stringify(online),
    )

    site.state.failing.clear()
    const from = loads.count
    await checkForUpdate(page)
    const landed = await updateLanded(page, loads, from, 1)
    check(where, 'the page reloads into the new worker', landed.reloaded, `${loads.count - from} documents loaded`)
    check(where, 'the next deploy installs', landed.replaced, landed.paths.join(', '))
    await controlled(page)
    await goOffline(site, context, engine)
    await opensOffline(where, page, site.origin, ['/'])
  } finally {
    await context.close()
    await site.close()
  }
}

const turnPage = (
  page,
  states,
  away = 0,
) =>
  page.evaluate(
    ([ms, turns]) => {
      window.passTime(ms)
      for (const state of turns) {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      }
    },
    [away, states],
  )
/** The page is left and looked at again, `away` ms later by its own clock. */
const comeBackTo = (
  page,
  away = LOOK_GAP_MS,
) => turnPage(page, ['hidden', 'visible'], away)
/** The page is left. */
const leave = (page) => turnPage(page, ['hidden'])

/** Where a tab keeps how many pages it has started (`openInstalled`). */
const PAGES_STARTED = 'verify-pages-started'

const isNext = (page) => page.evaluate(() => document.documentElement.hasAttribute('data-next')).catch(() => false)

/** How many pages the tab has started since `openInstalled` gave it over, or null while one is taking over from another. */
const pagesStarted = (page) =>
  page.evaluate((key) => Number(sessionStorage.getItem(key)), PAGES_STARTED).catch(() => null)

/**
 * Whether the new version opens, once and no more, and what was seen. A page can be read before it has finished
 * loading, so its load is waited for, and then a moment in which a second page would come. Pages are counted as they
 * start and not only as they finish: one that loads itself again before it has finished never counts as a load.
 */
async function opensNextOnce(
  page,
  loads,
) {
  const opened = await until(() => isNext(page))
  const finished = opened && (await until(() => loads.count > 0))
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  const started = await pagesStarted(page)
  const seen = `${started ?? 'unknown'} pages started, ${loads.count} finished loading`
  if (!opened) return { ok: false, seen: `the new version never opened: ${seen}` }
  if (!finished) return { ok: false, seen: `the new version opened and never finished loading: ${seen}` }
  return { ok: started === 1 && loads.count === 1 && (await isNext(page)), seen }
}

const looksSince = (
  site,
  mark,
) => site.state.requests.slice(mark).filter(({ path }) => path === '/sw.js').length

/**
 * A page whose clock can be moved on (`comeBackTo`), opened under a worker as an app that is already installed is. A
 * browser looks for a new worker by itself once a page has loaded, a second or two later, and that look is waited for:
 * what is deployed afterwards is found only if the app looks. The tab counts the pages it starts from then on, before
 * anything of theirs runs (`pagesStarted`).
 */
async function openInstalled(
  context,
  site,
) {
  await context.addInitScript((key) => {
    const now = Date.now
    let passed = 0
    window.passTime = (ms) => (passed += ms)
    Date.now = () => now() + passed
    // Two tabs of one context have this script twice, and a page is counted once. A blank page has no storage to count in.
    if (window.pageCounted || window.top !== window || location.protocol === 'about:') return
    window.pageCounted = true
    sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key)) + 1))
  }, PAGES_STARTED)
  const page = await context.newPage()
  await page.goto(`${site.origin}/`)
  await controlled(page)
  const mark = site.state.requests.length
  await page.goto(`${site.origin}/`)
  await openingGone(page)
  if (!(await until(() => looksSince(site, mark) > 0))) throw new Error('The browser never looked for a new worker')
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  await page.evaluate((key) => sessionStorage.setItem(key, '0'), PAGES_STARTED)
  return page
}

/**
 * An app left open across a deploy has the new version once it is looked at again, without being closed: not on every
 * return, not over a form, not under the hands of somebody who has gone on using it, and quietly with no network.
 */
async function newVersionOnReturn(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, brought back after a deploy`
  const next = buildNextSite(DIST, join(tmp, `next-${engine}`))
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext()
  const page = await openInstalled(context, site)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const loads = countLoads(page)
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const form = page.getByRole('dialog')
  const box = form.getByLabel('Description').filter({ visible: true }).first()
  const openForm = () => page.getByRole('button', { name: 'Add transaction', exact: true }).first().click()
  const closeForm = async () => {
    await box.fill('')
    await form.getByRole('button', { name: 'Close' }).last().click()
    await until(async () => (await form.count()) === 0)
  }
  try {
    site.state.root = next
    let mark = site.state.requests.length
    await comeBackTo(page, 60_000)
    await wait(1_500)
    check(where, 'a quick switch to another app and back asks nothing', looksSince(site, mark) === 0)

    await openForm()
    await box.fill('Dinner with Ana')
    await comeBackTo(page)
    await wait(1_500)
    check(
      where,
      'with a form open it does not look, and what is typed stays',
      looksSince(site, mark) === 0 && loads.count === 0 && (await box.inputValue()) === 'Dinner with Ana',
      `${looksSince(site, mark)} looks, ${loads.count} loads`,
    )
    await closeForm()

    await goOffline(site, context, engine)
    await comeBackTo(page, 0)
    await wait(2_000)
    const words = await page.evaluate(() => document.body.innerText)
    check(
      where,
      'with no network nothing is said about it, and the page stays',
      loads.count === 0 && errors.length === 0 && !/update|version/i.test(words) && words.includes('Recent activity'),
      `${loads.count} loads, errors: ${errors.join(', ') || 'none'}`,
    )
    // Chromium says that the network is back, which is a look too.
    mark = site.state.requests.length
    const answer = site.hold('/sw.js')
    await comeBack(site, context, engine)

    // The form is opened while the new version is on its way, which is the reload's to wait for.
    await comeBackTo(page, 0)
    const looked = await until(() => looksSince(site, mark) > 0)
    check(where, 'the first return after that looks, once', looked && looksSince(site, mark) === 1)
    await page.evaluate(() =>
      navigator.serviceWorker.addEventListener('controllerchange', () => (window.workerReplaced = true)),
    )
    await openForm()
    await box.fill('Dinner with Ana')
    answer()
    const replaced = await until(() => page.evaluate(() => window.workerReplaced === true))
    await wait(1_500)
    check(
      where,
      'a form opened before the new version came keeps what is typed',
      replaced && loads.count === 0 && (await box.inputValue()) === 'Dinner with Ana',
      `replaced ${replaced}, ${loads.count} loads`,
    )
    await closeForm()
    await page.getByRole('button', { name: 'Transactions', exact: true }).first().click()
    const search = page.getByLabel('Search transactions').filter({ visible: true }).first()
    await search.fill('a')
    await search.blur()
    await wait(2_500)
    check(
      where,
      'nor does it come once the form is closed, over the screen they have gone on to',
      loads.count === 0 && (await search.inputValue()) === 'a',
      `${loads.count} loads`,
    )
    await leave(page)
    const opened = await opensNextOnce(page, loads)
    check(where, 'and the new version opens as they leave the app', opened.ok, opened.seen)

    await openingGone(page)
    await comeBackTo(page)
    await wait(2_000)
    const since = await pagesStarted(page)
    check(
      where,
      'the next return finds nothing new and loads nothing',
      loads.count === 1 && since === 1,
      `${since} pages started, ${loads.count} finished loading`,
    )
    await goOffline(site, context, engine)
    await opensOffline(where, page, site.origin, ['/'])
    check(where, 'and with no network it is the new version that opens', await isNext(page))
  } finally {
    await context.close()
    await site.close()
  }
}

/** What somebody was in the middle of when they left, in no dialog and with nothing focused, is there when they are back. */
async function newVersionOverWork(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, brought back to work under way`
  const next = buildNextSite(DIST, join(tmp, `next-work-${engine}`))
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext()
  try {
    const page = await openInstalled(context, site)
    const loads = countLoads(page)
    await page.getByRole('button', { name: 'Transactions', exact: true }).first().click()
    await page.getByRole('button', { name: 'Select', exact: true }).first().click()
    await page
      .locator('label')
      .filter({ has: page.getByRole('checkbox') })
      .first()
      .click()
    const picked = () =>
      page
        .getByText(/^1 selected/)
        .filter({ visible: true })
        .count()
    const before = await picked()
    site.state.root = next
    const mark = site.state.requests.length
    await comeBackTo(page)
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    check(
      where,
      'a picked row is still picked, and nothing was asked',
      before > 0 && (await picked()) === before && loads.count === 0 && looksSince(site, mark) === 0,
      `${before} before, ${await picked()} after, ${loads.count} loads, ${looksSince(site, mark)} looks`,
    )
    await page.getByRole('button', { name: 'Cancel', exact: true }).first().click()
    await comeBackTo(page)
    const opened = await opensNextOnce(page, loads)
    check(where, 'and the return after picking has ended opens the new version', opened.ok, opened.seen)
  } finally {
    await context.close()
    await site.close()
  }
}

/** Two tabs of the app: a new version found by one replaces the worker of both, and each loads itself once. */
async function newVersionInTwoTabs(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, two tabs brought back after a deploy`
  const next = buildNextSite(DIST, join(tmp, `next-tabs-${engine}`))
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext()
  const tabs = [await openInstalled(context, site), await openInstalled(context, site)]
  const loads = tabs.map(countLoads)
  try {
    site.state.root = next
    await Promise.all(tabs.map((tab) => comeBackTo(tab)))
    const landed = await until(
      async () => (await Promise.all(tabs.map(isNext))).every(Boolean) && loads.every(({ count }) => count > 0),
    )
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      await Promise.all(tabs.map((tab) => comeBackTo(tab)))
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const finished = loads.map(({ count }) => count).join(' and ')
    const started = (await Promise.all(tabs.map(pagesStarted))).join(' and ')
    check(
      where,
      'each opens the new version with one load, and no more follow',
      landed && finished === '1 and 1' && started === '1 and 1',
      `${started} pages started, ${finished} finished loading`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** Two decisions made on the card just before the new version lands keep their Undo, and reach the server once each. */
async function newVersionOverDecisions(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, two decisions held as a new version lands`
  const next = buildNextSite(DIST, join(tmp, `next-decisions-${engine}`))
  const site = await siteWithTwoDecisions()
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
  try {
    await context.clock.install({ time: new Date(NOW) })
    await context.addInitScript(() => localStorage.setItem('exp-review-card', 'open'))
    const page = await openInstalled(context, site)
    site.state.root = next
    const mark = site.state.requests.length
    const answer = site.hold('/sw.js')
    await comeBackTo(page)
    await until(() => looksSince(site, mark) > 0)
    await page.getByRole('button', { name: /^Yes, same/ }).click()
    await page.getByRole('button', { name: /^Mark / }).click()
    const sent = () =>
      site.state.requests
        .slice(mark)
        .flatMap(({ path }) => /^\/api\/recommendations\/[^/]+\/([^/]+)$/.exec(path)?.[1] ?? [])
    await page.evaluate(() =>
      navigator.serviceWorker.addEventListener('controllerchange', () => (window.workerReplaced = true)),
    )
    answer()
    const replaced = await until(() => page.evaluate(() => window.workerReplaced === true))
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const early = sent().length
    check(where, 'they can still be undone', replaced && early === 0 && !(await isNext(page)), `${early} sent`)
    await leave(page)
    const landed = await until(() => isNext(page))
    await until(() => sent().length >= 2)
    // And a moment in which one of them would be sent again.
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    check(
      where,
      'as the app is left both reach the server, once each',
      landed && early === 0 && sent().sort().join() === 'card-bill,same',
      `landed ${landed}, ${early} sent before it, then ${sent().join(', ') || 'nothing'}`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** Behind Access, a session that has ended is a redirect to the sign-in page, and the worker must pass it on. */
async function behindAccess(
  browser,
  engine,
) {
  const where = `${engine}, behind Access`
  const login = await startLogin()
  const site = await startSite({ root: DIST, access: login.origin })
  const context = await browser.newContext()
  await context.addCookies([{ name: 'CF_Authorization', value: 'ok', url: site.origin }])
  const page = await context.newPage()
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    check(where, 'with a session the app opens', (await page.title()) === 'Keel', await page.title())

    await context.clearCookies()
    await page.goto(`${site.origin}/`)
    check(
      where,
      'without one, a launch reaches Access, not the shell',
      page.url().startsWith(login.origin) && (await page.title()) === 'Sign in',
      `${page.url()} ${await page.title()}`,
    )
    await page.goto(`${site.origin}/settings`)
    check(where, 'and so does a deep link', page.url().startsWith(login.origin), page.url())

    login.state.returnTo = site.origin
    await page.locator('#go').click()
    await page.waitForURL(`${site.origin}/settings`, { timeout: 10_000 }).catch(() => undefined)
    await page
      .locator('#root > *')
      .first()
      .waitFor({ timeout: 5_000 })
      .catch(() => undefined)
    check(
      where,
      'signing in brings the person back to the app, at the page they were going to',
      page.url() === `${site.origin}/settings` && (await page.title()) === 'Keel',
      `${page.url()} ${await page.title()}`,
    )

    await goOffline(site, context, engine)
    await login.close()
    const offline = await visit(page, site.origin, '/')
    check(where, 'with no network at all the shell opens', opens(offline), JSON.stringify(offline))
  } finally {
    await context.close().catch(() => undefined)
    await site.close().catch(() => undefined)
    await login.close().catch(() => undefined)
  }
}

/**
 * The session ends while the device holds a copy, and the launch is answered by the shell (the page is slow, the API
 * is not). Access answers the app's request with a redirect to its sign-in page on another origin. The app does not
 * follow it, so it can tell this from no answer: the copy opens and is kept, since it is no refusal, and a notice that
 * floats above the tab bar says the sign-in has ended. Its button loads the page, which Access answers with its
 * sign-in page, and signing in there comes back to the app.
 */
async function sessionEndedOverCopy(
  browser,
  engine,
) {
  const where = `${engine}, behind Access, a session that ends over a saved copy`
  const login = await startLogin()
  const site = await startSite({ root: DIST, access: login.origin })
  serveApi(site)
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
  await context.addCookies([{ name: 'CF_Authorization', value: 'ok', url: site.origin }])
  const page = await context.newPage()
  const notice = page.getByRole('status').filter({ hasText: SIGN_IN_ENDED })
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 10_000)
    check(where, 'signed in, nothing says the sign-in has ended', !(await says(page, SIGN_IN_ENDED)))

    await context.clearCookies()
    const release = site.hold('/')
    await launch(page, site.origin)
    check(
      where,
      'the app opens on the copy, and says the sign-in has ended',
      (await until(() => says(page, NEWEST_DESCRIPTION), NAVIGATION_ANSWER_SECONDS * 1000 + SLACK_MS)) &&
        (await until(() => says(page, SIGN_IN_ENDED), 5_000)),
      await page.locator('body').innerText(),
    )
    check(
      where,
      'once, and not beside the banner that says the server could not be reached',
      (await notice.count()) === 1 && !(await says(page, 'Showing saved data', true)),
      await page.locator('body').innerText(),
    )
    check(where, 'with nothing to change', !(await canAdd(page)))
    check(
      where,
      'and the copy is kept: a session that ended is not a refusal',
      (await savedKeys(page)).includes(`ledger:${OWNER}`),
      (await savedKeys(page)).join(', '),
    )

    await nothingMoves(page)
    const [box, tabs] = [
      await notice.boundingBox(),
      await page.getByRole('button', { name: 'Transactions' }).boundingBox(),
    ]
    check(
      where,
      'the notice floats above the tab bar, inside the screen',
      box !== null && tabs !== null && box.y + box.height <= tabs.y && box.x >= 0 && box.x + box.width <= 375,
      JSON.stringify({ box, tabs }),
    )
    await page.getByRole('button', { name: 'Transactions' }).click()
    check(where, 'and stays on another tab', await until(() => says(page, SIGN_IN_ENDED), 2_000))
    // A notice that stays would sit over whatever a sheet ends with, so it waits out of sight while one is open.
    await page.getByRole('button', { name: 'Filters' }).first().click()
    const sheet = page.locator('[aria-modal="true"]')
    check(
      where,
      'gives way to an open sheet',
      (await until(async () => (await sheet.count()) > 0, 3_000)) &&
        (await until(async () => !(await notice.isVisible()), 2_000)),
      `sheets: ${await sheet.count()}`,
    )
    await page.keyboard.press('Escape')
    check(
      where,
      'and is back when the sheet has closed',
      await until(async () => (await sheet.count()) === 0 && (await notice.isVisible()), 3_000),
    )

    // The page now answers, but takes longer than the worker waits before it gives a launch the shell. A press that
    // was answered by the shell would open the app on the same copy with the same button, and never sign in.
    release()
    const fast = site.slow('/', PAGE_MS)
    const address = page.url()
    const atSignIn = async () => page.url().startsWith(login.origin) && (await page.title()) === 'Sign in'
    await page.getByRole('button', { name: /^Sign in again/ }).click()
    check(
      where,
      `Sign in again reaches the sign-in page in one press, though the page takes ${PAGE_MS} ms`,
      await until(atSignIn, PAGE_MS + SLACK_MS),
      `${page.url()} ${await page.title()}`,
    )
    await page.locator('#go').click()
    check(
      where,
      'and signing in brings the person back to the app, live, with the notice gone',
      (await until(() => canAdd(page), PAGE_MS + 15_000)) && !(await says(page, SIGN_IN_ENDED)),
      await page.locator('body').innerText(),
    )
    check(
      where,
      'at the address they were at, with nothing of the sign-in left on it',
      page.url() === address,
      page.url(),
    )
    check(
      where,
      'with their copy still on the device',
      (await savedKeys(page)).includes(`ledger:${OWNER}`),
      (await savedKeys(page)).join(', '),
    )

    // With no copy the screen that says the session may have expired has its own Sign in, on the same slow page.
    await context.clearCookies()
    await forgetCopies(page)
    await launch(page, site.origin)
    check(
      where,
      'with no copy, the launch ends on the screen that says the session may have expired',
      await until(() => says(page, /session may have expired/), NAVIGATION_ANSWER_SECONDS * 1000 + SLACK_MS),
      await page.locator('body').innerText(),
    )
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    check(
      where,
      `and its Sign in reaches the sign-in page in one press, though the page takes ${PAGE_MS} ms`,
      await until(atSignIn, PAGE_MS + SLACK_MS),
      `${page.url()} ${await page.title()}`,
    )
    fast()
  } finally {
    await context.close().catch(() => undefined)
    await site.close().catch(() => undefined)
    await login.close().catch(() => undefined)
  }
}

/**
 * The same notice on a 320px screen with the text at 125% (a larger default font size), where its words have the least
 * room: they wrap whole, with nothing cut off, and the foot of the page leaves room for however tall it grows.
 */
async function signInEndedNarrowLargeText(
  browser,
  engine,
) {
  const where = `${engine}, the sign-in-ended notice at 320px with larger text`
  const login = await startLogin()
  const site = await startSite({ root: DIST, access: login.origin })
  serveApi(site, 40)
  const context = await browser.newContext({ viewport: { width: 320, height: 640 } })
  // A style sheet, which the app does not touch: it writes its own properties into the root's inline style.
  await context.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      // A sheet, since the page's policy stops a `<style>`.
      const larger = new CSSStyleSheet()
      larger.replaceSync('html { font-size: 125% !important; }')
      document.adoptedStyleSheets.push(larger)
    })
  })
  await context.addCookies([{ name: 'CF_Authorization', value: 'ok', url: site.origin }])
  const page = await context.newPage()
  const notice = page.getByRole('status').filter({ hasText: SIGN_IN_ENDED })
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 10_000)
    await context.clearCookies()
    const release = site.hold('/')
    await launch(page, site.origin)
    check(
      where,
      'the notice shows',
      await until(() => says(page, SIGN_IN_ENDED), NAVIGATION_ANSWER_SECONDS * 1000 + SLACK_MS),
      await page.locator('body').innerText(),
    )
    release()
    await page.getByRole('button', { name: 'Transactions' }).click()
    // The list is there too, for the end of the page to be its end.
    await page.getByPlaceholder(/Description, notes or amount/).waitFor()
    await page.getByText(deepDescription(1), { exact: true }).first().waitFor()
    await nothingMoves(page)
    const cut = await notice.evaluate((el) =>
      [...el.querySelectorAll('div')]
        .filter((part) => part.scrollWidth > part.clientWidth + 1)
        .map((part) => part.textContent),
    )
    check(where, 'none of its words are cut off', cut.length === 0, cut.join(' | '))
    const [box, button, tabs] = [
      await notice.boundingBox(),
      await notice.getByRole('button').boundingBox(),
      await page.getByRole('button', { name: 'Transactions' }).boundingBox(),
    ]
    check(
      where,
      'it and its button are inside the screen, above the tab bar',
      box !== null &&
        button !== null &&
        tabs !== null &&
        box.x >= 0 &&
        box.x + box.width <= 320 &&
        box.y + box.height <= tabs.y &&
        button.x >= box.x &&
        button.x + button.width <= box.x + box.width &&
        button.y + button.height <= box.y + box.height,
      JSON.stringify({ box, button, tabs }),
    )
    /** Scrolls to the end, which goes further down when more of the list is drawn, and reads what is there. */
    const atTheEnd = async () => {
      const last = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        return Math.max(
          ...[...document.querySelectorAll('main *')]
            .filter((el) => el.children.length === 0 && el.getBoundingClientRect().height > 0)
            .map((el) => el.getBoundingClientRect().bottom),
        )
      })
      return { last, top: (await notice.boundingBox())?.y ?? 0 }
    }
    const { last, top } = await atRest(atTheEnd, 400)
    check(where, 'and the last line of the page, scrolled to the end, is above it', last <= top, `${last} > ${top}`)
  } finally {
    await context.close().catch(() => undefined)
    await site.close().catch(() => undefined)
    await login.close().catch(() => undefined)
  }
}

/**
 * The app is opened with no network, on its copy. The network comes back, and the sign-in has ended meanwhile. The
 * browser's own report that the connection is back is all it takes: the app asks the server once, and says the
 * sign-in has ended, with nothing pressed. It asks once, and not again while nothing changes.
 */
async function signInEndedOnReturn(
  browser,
  engine,
) {
  const where = `${engine}, behind Access, back on a connection with the sign-in ended`
  const login = await startLogin()
  const site = await startSite({ root: DIST, access: login.origin })
  serveApi(site)
  const context = await browser.newContext()
  await context.addCookies([{ name: 'CF_Authorization', value: 'ok', url: site.origin }])
  const page = await context.newPage()
  const asked = () => site.state.requests.filter((request) => request.path === '/api/access/status').length
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 10_000)
    await until(() => canAdd(page), 10_000)

    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    check(
      where,
      'with no network the app opens on the copy, and says nothing of the sign-in',
      (await until(() => says(page, NEWEST_DESCRIPTION), 10_000)) && !(await says(page, SIGN_IN_ENDED)),
      await page.locator('body').innerText(),
    )

    await context.clearCookies()
    await site.bringUp()
    const before = asked()
    // Only Chromium can be told it is offline here, so only there is the report the browser's own. For WebKit the
    // same event is sent to the page, which is all the app hears of it in any browser.
    if (engine === 'chromium') await context.setOffline(false)
    else await page.evaluate(() => window.dispatchEvent(new Event('online')))
    check(
      where,
      'when the connection is back, it says the sign-in has ended with nothing pressed',
      await until(() => says(page, SIGN_IN_ENDED), 5_000),
      await page.locator('body').innerText(),
    )
    await page.waitForTimeout(3_000)
    check(
      where,
      'having asked the server who is signed in once, and not again',
      asked() - before === 1,
      `${asked() - before}`,
    )
    check(
      where,
      'and the copy is kept',
      (await savedKeys(page)).includes(`ledger:${OWNER}`),
      (await savedKeys(page)).join(', '),
    )
  } finally {
    await context.close().catch(() => undefined)
    await site.close().catch(() => undefined)
    await login.close().catch(() => undefined)
  }
}

/**
 * A page left while scripts it asked for are still on their way, as just after the app opens on a slow connection.
 * Leaving ends those requests, and WebKit ends them while the page still runs. The app used to take that for a build
 * whose files are gone and reload itself, which took the place of the navigation: a link reloaded the app where it was.
 * The page the link goes to takes a moment to answer, as any page over a network does; one that answers at once is
 * there before the reload can start.
 *
 * Safari on an iPhone sends a page no `beforeunload`, and this WebKit does, so the second run takes that event away:
 * what is left to tell the app that it is being left is what an iPhone gives it.
 */
async function leftWhileScriptsLoad(
  browser,
  engine,
  tmp,
) {
  await leftWhileScriptsLoadIn(browser, engine, tmp, { beforeUnload: true })
  await leftWhileScriptsLoadIn(browser, engine, tmp, { beforeUnload: false })
}

async function leftWhileScriptsLoadIn(
  browser,
  engine,
  tmp,
  { beforeUnload },
) {
  const told = beforeUnload ? '' : ', in a browser that sends no beforeunload'
  const where = `${engine}, a page left while its scripts are still loading${told}`
  const site = await startSite({ root: buildSlowWorkerSite(DIST, join(tmp, 'slow-worker'), 2_000) })
  const context = await browser.newContext()
  if (!beforeUnload) {
    await context.addInitScript(() => {
      const listen = window.addEventListener.bind(window)
      window.addEventListener = (
        type,
        ...rest
      ) => (type === 'beforeunload' ? undefined : listen(type, ...rest))
    })
  }
  const page = await context.newPage()
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    const loading = new Set()
    const script = (request) => /^\/assets\/.*\.js$/.test(new URL(request.url()).pathname)
    page.on('request', (request) => script(request) && loading.add(request))
    page.on('requestfinished', (request) => loading.delete(request))
    page.on('requestfailed', (request) => loading.delete(request))
    // Not `load`: Safari's waits for the app's font too, and the scripts would be here by then.
    await visit(page, site.origin, '/settings', 'domcontentloaded')
    site.slow('/goals', 1_500)
    const onTheirWay = loading.size
    await page.evaluate(() => {
      const link = document.createElement('a')
      link.href = '/goals'
      document.body.append(link)
      link.click()
    })
    await page.waitForURL(`${site.origin}/goals`, { timeout: 10_000 }).catch(() => undefined)
    check(
      where,
      'a script was still on its way when the link was pressed',
      onTheirWay > 0,
      `${onTheirWay} on their way`,
    )
    check(
      where,
      'the link is followed, and the app does not reload in its place',
      page.url() === `${site.origin}/goals`,
      page.url(),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/**
 * What the Dashboard's card and every other tab's line say to an account that may not write and never had a free month,
 * as these stand-in people have none (`src/ui/subscription/subscriptionWords.ts`).
 */
const READ_ONLY = 'You don’t have a subscription'

const ANA = { sub: 'stand-in-ana', email: 'ana@example.com' }
const BEN = { sub: 'stand-in-ben', email: 'ben@example.com' }

/** The same small ledger with its newest row named for `who`, so a screen that shows it can be told from any other. */
function ledgerOf(who) {
  const dataset = demoDataset(new Date())
  dataset.transactions[0].description = `Only for ${who.sub}`
  return dataset
}
const rowOf = (who) => `Only for ${who.sub}`

/**
 * A host of the app's own sign-in (`offlineStart/signIn.mjs`), where everyone may write until told otherwise. `as` gives
 * the browser a session of `who` and the site their ledger, as signing in and out would, and returns their account.
 */
async function startOwnSignIn(options) {
  const signIn = await startSignIn(options)
  signIn.setFree(true)
  signIn.setStarted(true)
  const site = await startSite({ root: DIST, signIn })
  const accountOf = ({ email }) => `u${signIn.db.prepare('SELECT id FROM users WHERE email = ?').get(email).id}`
  return {
    signIn,
    site,
    accountOf,
    async as(
      context,
      who,
    ) {
      const cookie = await signIn.sessionFor(who)
      // One the server set stays beside an added one in WebKit, and is the one it then sends.
      await context.clearCookies({ name: cookie.name })
      await context.addCookies([{ ...cookie, url: site.origin }])
      serveLedgerParts(site, ledgerOf(who), who.sub)
      return accountOf(who)
    },
    async close() {
      await site.close().catch(() => undefined)
      await signIn.close().catch(() => undefined)
    },
  }
}

/** Opens the app as `who` and waits until it is live and has kept its copy. Returns their account. */
async function openAs(
  own,
  context,
  page,
  who,
) {
  const account = await own.as(context, who)
  await page.goto(`${own.site.origin}/`)
  await controlled(page)
  await until(() => says(page, rowOf(who)), 10_000)
  await until(async () => (await savedKeys(page)).includes(`ledger:${account}`), 5_000)
  return account
}

/** Puts in the browser what the app keeps there for `account` beside the copy, as the app writes it. */
const keepSettings = (
  page,
  account,
) =>
  page.evaluate((who) => {
    const stopped = { 'gym|1|1|expense': { after: '2020-01-05', label: 'Gym they stopped' } }
    localStorage.setItem(`expense:stopped-recurring:${who}`, JSON.stringify(stopped))
    localStorage.setItem(`expense:dismissed-recurring:${who}`, JSON.stringify(['gym|1|1|expense|2020-02']))
    localStorage.setItem('exp-theme', 'dark')
  }, account)

const settingsKept = (page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => /^(expense|expenses|exp-onboarding)[:-].*:/.test(key)))

/** On a host of the app's own sign-in: the copy is the account's, opens with no network, and a session that ran out keeps it. */
async function ownSignInRanOut(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, a session that runs out`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    const account = await openAs(own, context, page, ANA)
    check(where, 'signed in, the app is live and editable', await until(() => canAdd(page), 10_000))
    check(
      where,
      'and its copy is kept under the account and not the address',
      (await savedKeys(page)).join() === `ledger:${account}`,
      (await savedKeys(page)).join(', '),
    )
    const menu = page.getByRole('button', { name: /navigat/i })
    check(where, 'and there is no menu of the other apps', (await menu.count()) === 0, `${await menu.count()}`)

    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    check(
      where,
      'with no network it opens on the copy, read-only, with no word of the sign-in',
      (await until(() => says(page, rowOf(ANA)), 10_000)) &&
        (await says(page, /Editing is disabled until/)) &&
        !(await canAdd(page)) &&
        !(await says(page, SIGN_IN_ENDED)),
      await page.locator('body').innerText(),
    )
    check(where, 'and still with no menu of the other apps', (await menu.count()) === 0, `${await menu.count()}`)

    await comeBack(site, context, engine)
    await keepSettings(page, account)
    signIn.loseSessions()
    await page.goto(`${site.origin}/`)
    check(
      where,
      'once the session has run out, it opens on the copy with the notice',
      (await until(() => says(page, rowOf(ANA)), 10_000)) && (await until(() => says(page, SIGN_IN_ENDED), 5_000)),
      await page.locator('body').innerText(),
    )
    check(where, 'with nothing to change', !(await canAdd(page)))
    check(
      where,
      'and the copy and the settings are kept',
      (await savedKeys(page)).join() === `ledger:${account}` && (await settingsKept(page)).length === 2,
      `${await savedKeys(page)}; ${await settingsKept(page)}`,
    )

    await own.as(context, ANA)
    await page.getByRole('button', { name: 'Refresh data' }).click()
    check(
      where,
      'signed in again, a refresh makes the app live where it is, and the notice goes',
      (await until(() => canAdd(page), 10_000)) && (await until(async () => !(await says(page, SIGN_IN_ENDED)), 5_000)),
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/** A session ended on purpose, as from another device: nothing of the person's stays, on the screen or on the device. */
async function ownSignInEnded(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, a session that is ended`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const page = await context.newPage()
  const nothingLeft = async () => (await savedKeys(page)).length === 0 && (await settingsKept(page)).length === 0
  const left = async () => `${await savedKeys(page)}; ${await settingsKept(page)}`
  try {
    const account = await openAs(own, context, page, ANA)
    await keepSettings(page, account)
    const other = await context.newPage()
    await other.goto(`${site.origin}/`)
    await until(() => canAdd(other), 10_000)

    await signIn.endSessions()
    await page.getByRole('button', { name: 'Refresh data' }).click()
    check(
      where,
      'a refresh takes the app off the screen',
      await until(async () => !(await says(page, rowOf(ANA))), 10_000),
      await page.locator('body').innerText(),
    )
    check(where, 'and the copy and the settings off the device', await until(nothingLeft, 5_000), await left())
    check(
      where,
      'and leaves what is the device’s own',
      (await page.evaluate(() => localStorage.getItem('exp-theme'))) === 'dark',
    )
    check(
      where,
      'and another tab open on the app follows, with nothing pressed',
      await until(async () => !(await says(other, rowOf(ANA))), 5_000),
      await other.locator('body').innerText(),
    )
    await other.close()

    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    check(
      where,
      'with no network after that, a launch has nothing to show',
      (await until(async () => (await page.getByRole('button', { name: 'Try again' }).count()) > 0, 10_000)) &&
        !(await says(page, rowOf(ANA))),
      await page.locator('body').innerText(),
    )
    await comeBack(site, context, engine)

    // The same word at a start, before anything has been shown.
    await openAs(own, context, page, ANA)
    await keepSettings(page, account)
    // The page is left first: a request it still had to make would hear of the end before the launch does.
    await page.goto('about:blank')
    await signIn.endSessions()
    // Every answer is held, since the first one of any kind would close the copy.
    const release = site.hold()
    await launch(page, site.origin)
    const limit = NAVIGATION_ANSWER_SECONDS * 1000 + ACCESS_ANSWER_MS
    const opened = await until(() => says(page, rowOf(ANA)), limit + SLACK_MS)
    release()
    check(
      where,
      'an answer that comes after the copy has opened closes it and takes it',
      opened && (await until(async () => !(await says(page, rowOf(ANA))), 5_000)) && (await until(nothingLeft, 5_000)),
      `opened: ${opened}; ${await left()}`,
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/** Two people use one browser, one after the other, in the same tab and with a tab of the first left open. */
async function ownSignInTwoPeople(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, two people on one browser`
  const own = await startOwnSignIn()
  const { site } = own
  const context = await browser.newContext()
  // Every change of every page is looked at, so a row shown for one frame is seen.
  await context.addInitScript((row) => {
    window.rowSeen = false
    const look = () => (window.rowSeen ||= document.body?.innerText.includes(row) ?? false)
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true })
  }, rowOf(ANA))
  const page = await context.newPage()
  try {
    const ana = await openAs(own, context, page, ANA)
    check(
      where,
      'the first person’s row is on the screen, so the watch for it works',
      await page.evaluate(() => window.rowSeen),
    )
    const left = await context.newPage()
    await left.goto(`${site.origin}/`)
    await until(() => says(left, rowOf(ANA)), 10_000)

    const ben = await own.as(context, BEN)
    const release = site.hold('/api/expenses/reference')
    await page.goto(`${site.origin}/`)
    await page.waitForTimeout(3_000)
    release()
    check(
      where,
      'the app opens for the second person',
      (await until(() => says(page, rowOf(BEN)), 10_000)) && (await until(() => canAdd(page), 10_000)),
      await page.locator('body').innerText(),
    )
    check(where, 'and the first person’s row was never on that page', !(await page.evaluate(() => window.rowSeen)))
    check(
      where,
      'and only the second person’s copy is on the device',
      await until(async () => (await savedKeys(page)).join() === `ledger:${ben}`, 5_000),
      `${await savedKeys(page)}, where the first is ledger:${ana}`,
    )
    check(
      where,
      'the tab left open changes hands by itself',
      (await until(() => says(left, rowOf(BEN)), 10_000)) && !(await says(left, rowOf(ANA))),
      await left.locator('body').innerText(),
    )
    check(
      where,
      'and keeps no copy under the first person’s name',
      (await savedKeys(left)).join() === `ledger:${ben}`,
      (await savedKeys(left)).join(', '),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/**
 * The first person's tab has asked who is signed in, and the answer is still on its way when the second person signs in
 * from another tab. The old answer names the first person. It must not put them back, whether the tab was told or not.
 */
async function ownSignInLateAnswer(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, an answer about the person before`
  const own = await startOwnSignIn()
  const { site } = own
  const context = await browser.newContext()
  const page = await context.newPage()
  const noted = () => page.evaluate(() => localStorage.getItem('keel:account'))
  const rowsKept = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('expense-tracker-offline', 1)
          open.onsuccess = () => {
            const all = open.result.transaction('snapshots').objectStore('snapshots').getAll()
            all.onsuccess = () => resolve(JSON.stringify(all.result))
          }
        }),
    )
  try {
    const ana = await openAs(own, context, page, ANA)
    await until(() => canAdd(page), 10_000)
    const asked = () => site.state.requests.filter((request) => request.path === '/api/access/status').length
    const before = asked()
    const release = site.hold('/api/access/status')
    await page.getByRole('button', { name: 'Refresh data' }).click()
    await until(() => asked() > before, 5_000)
    // Only that request waits: it carries the first person's session, and the ones after it are answered as ever.
    site.state.holding.delete('/api/access/status')

    const ben = await own.as(context, BEN)
    const other = await context.newPage()
    await other.goto(`${site.origin}/`)
    await until(async () => (await says(other, rowOf(BEN))) && (await noted()) === ben, 10_000)
    await other.close()
    release()
    await page.waitForTimeout(3_000)
    check(
      where,
      'the tab is the second person\u2019s',
      (await until(() => says(page, rowOf(BEN)), 10_000)) && !(await says(page, rowOf(ANA))),
      await page.locator('body').innerText(),
    )
    check(where, 'and so is the browser', (await noted()) === ben, `${await noted()}, where the first is ${ana}`)
    check(
      where,
      'and the one copy on the device is theirs, with nothing in it under the first person\u2019s name',
      (await until(async () => (await savedKeys(page)).join() === `ledger:${ben}`, 5_000)) &&
        !(await rowsKept()).includes(rowOf(ANA)),
      (await savedKeys(page)).join(', '),
    )

    // The first person signs in again later, and the server is slow with their ledger.
    await own.as(context, ANA)
    const releaseLedger = site.hold('/api/expenses/reference')
    await page.goto(`${site.origin}/`)
    await page.waitForTimeout(2_000)
    check(
      where,
      'and the first person, back later, is shown nothing of the second\u2019s',
      !(await says(page, rowOf(BEN))),
    )
    releaseLedger()
    check(where, 'but their own', await until(() => says(page, rowOf(ANA)), 10_000))
  } finally {
    await context.close()
    await own.close()
  }
}

const providerButtons = (page) =>
  page.getByRole('button', { name: /^Continue with/ }).evaluateAll((all) => all.map((b) => b.textContent))
const atProvider = (
  page,
  name,
) => page.waitForURL((url) => url.pathname === `/${name}`, { timeout: 10_000 })

/**
 * Goes back through the history from where the page is, at most `steps` times, and returns every address it passed.
 * A return from a provider replaced its own entry, so none of them carries a hand-over or an error.
 */
async function addressesBack(
  page,
  steps,
) {
  const seen = []
  for (let i = 0; i < steps; i++) {
    const went = await page.goBack({ timeout: 10_000 }).catch(() => null)
    if (went === null && page.url() === 'about:blank') break
    seen.push(page.url())
  }
  return seen
}

/**
 * The sign-in screen at a host of the app's own sign-in, with the stand-in Apple and Google: a launch with no session
 * shows it; cancelling comes back to it; agreeing opens the app where the person was, with nothing of the trip left in
 * the address or the history; and a session ended everywhere brings it back with the line that says so.
 */
async function ownSignInScreen(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, the sign-in screen`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    signIn.person = ANA
    serveLedgerParts(site, ledgerOf(ANA), ANA.sub)
    await page.goto(`${site.origin}/transactions`)
    check(
      where,
      'a launch with no session shows the screen, with Apple first',
      (await until(() => says(page, 'Sign in to Keel'), 10_000)) &&
        (await until(async () => (await providerButtons(page)).join() === 'Continue with Apple,Continue with Google')),
      `${await providerButtons(page)}; ${await page.locator('body').innerText()}`,
    )
    check(where, 'and the line for a browser never signed in', await says(page, 'Used Keel before?'))
    if (engine === 'chromium') {
      await context.setOffline(true)
      const off = page.getByRole('button', { name: 'Continue with Apple' })
      check(
        where,
        'offline, it says so and both buttons are off',
        (await until(() => says(page, 'Connect to the internet to sign in.'), 5_000)) && (await off.isDisabled()),
      )
      await context.setOffline(false)
      await until(async () => !(await off.isDisabled()), 5_000)
    }

    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await atProvider(page, 'google')
    await page.locator('#cancel').click()
    check(
      where,
      'cancelling at the provider comes back to the screen, which says so',
      await until(() => says(page, 'Sign-in was cancelled.'), 10_000),
      await page.locator('body').innerText(),
    )
    check(where, 'with nothing of the trip in the address', !page.url().includes('#'), page.url())

    await page.getByRole('button', { name: 'Continue with Apple' }).click()
    await atProvider(page, 'apple')
    await page.locator('#agree').click()
    check(
      where,
      'agreeing at the provider opens the app, live',
      (await until(() => canAdd(page), 15_000)) && (await says(page, rowOf(ANA))),
      await page.locator('body').innerText(),
    )
    check(where, 'where the person was', new URL(page.url()).pathname === '/transactions', page.url())
    check(where, 'with the hand-over gone from the address', !page.url().includes('signed-in'), page.url())
    const back = await addressesBack(page, 4)
    check(
      where,
      'and from the history',
      back.length > 0 && !back.some((address) => /signed-in|sign-in-error/.test(address)),
      back.join(' < '),
    )

    await page.goto(`${site.origin}/`)
    await until(() => canAdd(page), 10_000)
    await signIn.endSessions('everywhere')
    await page.getByRole('button', { name: 'Refresh data' }).click()
    check(
      where,
      'signed out everywhere, the screen comes back and says so',
      await until(() => says(page, 'You were signed out on all your devices.'), 10_000),
      await page.locator('body').innerText(),
    )
    check(where, 'and names the way that worked last', await says(page, 'Last time you used Apple.'))
  } finally {
    await context.close()
    await own.close()
  }
}

const pagesAsked = (site) => site.state.requests.filter(({ path, mode }) => path === '/' && mode === 'navigate').length

/**
 * Ana's first sign-in on a device, held so that the worker becomes active while the page that comes back is on its way:
 * too late to answer for it, and too early to find it open. Returns whether it was active by then. `meanwhile` runs
 * before the page is answered.
 */
async function comesBackAsTheWorkerStarts(
  own,
  context,
  page,
  provider,
  meanwhile = () => undefined,
) {
  const { site, signIn } = own
  signIn.person = ANA
  serveLedgerParts(site, ledgerOf(ANA), ANA.sub)
  const part = `/assets/${readdirSync(join(DIST, 'assets')).find((file) => /^GoalsTab-.*\.js$/.test(file))}`
  const finishInstall = site.hold(part)
  // A public page starts no worker of its own, and can tell when the app's is active. Open from the start: WebKit ends a
  // worker that is still installing when no page of the site has been open for a while, as when the only one is at the
  // provider.
  const other = await context.newPage()
  await other.goto(`${site.origin}/privacy`)
  await page.goto(`${site.origin}/`)
  await page.locator(`[data-provider="${provider}"][aria-disabled="false"]`).waitFor({ timeout: 10_000 })
  await until(() => site.state.requests.some(({ path }) => path === part))
  await page.locator(`[data-provider="${provider}"]`).click()
  await atProvider(page, provider)

  const answerPage = site.hold('navigate /')
  const before = pagesAsked(site)
  await page.locator('#agree').click({ noWaitAfter: true })
  await until(() => pagesAsked(site) > before)
  finishInstall()
  const active = await until(() =>
    other.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated'),
  )
  await other.close()
  meanwhile()
  answerPage()
  return active
}

const opensGoals = async (page) => {
  await page.getByRole('button', { name: 'Goals', exact: true }).first().click()
  return until(() => says(page, 'Assumptions'), 5_000)
}

/**
 * The page a first sign-in comes back to misses the worker that became active meanwhile. It is loaded again, once, and
 * then every part of the app opens with no network and no second opening, also when a new version came during the trip.
 */
async function ownSignInAsTheWorkerStarts(
  browser,
  engine,
  tmp,
) {
  const next = buildNextSite(DIST, join(tmp, `next-sign-in-${engine}`))
  const trips = [
    { provider: 'google', during: '', root: DIST, isNew: false },
    { provider: 'apple', during: '', root: DIST, isNew: false },
    { provider: 'google', during: ' and a new version comes', root: next, isNew: true },
  ]
  for (const { provider, during, root, isNew } of trips) {
    const where = `${engine}, a first sign-in with ${provider} as the worker starts${during}`
    const own = await startOwnSignIn()
    const { site, signIn } = own
    const context = await browser.newContext()
    const page = await context.newPage()
    try {
      const active = await comesBackAsTheWorkerStarts(own, context, page, provider, () => (site.state.root = root))
      check(where, 'the worker is active before the page has come', active)
      const opened = await until(async () => (await canAdd(page)) && (await isNext(page)) === isNew, 15_000)
      check(where, 'the app opens, signed in', opened, await page.locator('body').innerText())
      const sessions = signIn.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n
      check(where, 'once', sessions === 1, `${sessions} sessions`)
      const taken = () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)).catch(() => false)
      check(where, 'the page has its worker', await until(taken, 5_000))
      await until(async () => (await savedKeys(page)).length === 1, 5_000)
      await goOffline(site, context, engine)
      check(
        where,
        'offline, a part that was not loaded yet opens',
        await opensGoals(page),
        await page.locator('body').innerText(),
      )
    } finally {
      await context.close()
      await own.close()
    }
  }
}

/**
 * A page is loaded again for its worker once in a tab and no more, and not at all where there is no worker to have: the
 * app then starts as it is.
 */
async function startsWithoutItsWorker(
  browser,
  engine,
) {
  const browsers = [
    { which: 'that still has no worker after it', options: {}, never: true, failing: null, pages: 2 },
    {
      which: 'in a browser that refuses workers',
      options: { serviceWorkers: 'block' },
      never: false,
      failing: null,
      pages: 1,
    },
    { which: 'whose worker does not install', options: {}, never: false, failing: 500, pages: 1 },
  ]
  for (const { which, options, never, failing, pages } of browsers) {
    const where = `${engine}, a page ${which}`
    const site = await startSite({ root: DIST })
    serveApi(site)
    if (failing) site.state.failing.set('/sw.js', failing)
    const context = await browser.newContext(options)
    const page = await context.newPage()
    try {
      await page.goto(`${site.origin}/`)
      const first = await until(() => canAdd(page), 15_000)
      check(where, 'a first visit opens the app with one load', first && pagesAsked(site) === 1, `${pagesAsked(site)}`)
      if (never) {
        await controlled(page)
        await context.addInitScript(() =>
          Object.defineProperty(ServiceWorkerContainer.prototype, 'controller', { get: () => null }),
        )
      }
      const before = pagesAsked(site)
      await page.goto(`${site.origin}/`)
      const again = await until(() => canAdd(page), 15_000)
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      const loads = pagesAsked(site) - before
      check(where, `the next opens it with ${pages}`, again && loads === pages, `opened ${again}, ${loads} loads`)
      await page.goto(`${site.origin}/`)
      const third = await until(() => canAdd(page), 15_000)
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      const more = pagesAsked(site) - before - loads
      check(where, 'and the one after that with 1', third && more === 1, `opened ${third}, ${more} loads`)
    } finally {
      await context.close()
      await site.close()
    }
  }
}

/**
 * The iPhone app's sign-in, with the app stood in for by its message handler: the provider's page opens in a sheet that
 * shares nothing with the web view, and the app hands the page what the address the sheet ended at carries
 * (docs/SIGN-IN-IPHONE.md). The page never leaves the site, says so when the person cancels, and once they agree opens
 * the app where they were, on a session of the app's.
 */
async function ownSignInInTheIPhoneApp(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, in the iPhone app`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const page = await context.newPage()
  const ends = []
  let choice = 'cancel'
  let version = 2
  /** The sheet: the person's choice on the provider's page, and the address the server then sends them to. */
  const sheet = async (authorizeUrl) => {
    const html = (await (await fetch(authorizeUrl)).text()).replaceAll('&#38;', '&')
    const link = new RegExp(`<a id="${choice}" href="([^"]+)"`).exec(html)[1]
    const end = (await fetch(link, { redirect: 'manual' })).headers.get('location')
    ends.push(end)
    const query = new URL(end).searchParams
    if (query.has('h')) return { ok: true, outcome: 'returned', handover: query.get('h') }
    return { ok: true, outcome: 'refused', why: query.get('error') }
  }
  try {
    signIn.person = ANA
    serveLedgerParts(site, ledgerOf(ANA), ANA.sub)
    await context.exposeFunction('keelApp', ({ op, authorizeUrl }) =>
      op === 'hello' ? { ok: true, version } : sheet(authorizeUrl),
    )
    await context.addInitScript(() => {
      const keel = { postMessage: (message) => window.keelApp(message) }
      Object.defineProperty(window, 'webkit', { configurable: true, value: { messageHandlers: { keel } } })
    })
    const visited = []
    page.on('framenavigated', (frame) => visited.push(frame.url()))
    await page.goto(`${site.origin}/transactions`)
    await until(() => says(page, 'Sign in to Keel'), 10_000)
    await controlled(page)
    const google = page.getByRole('button', { name: 'Continue with Google' })
    await until(async () => !(await google.isDisabled()), 5_000)
    await page.evaluate(() => (window.sameLoad = true))
    await google.click()
    check(
      where,
      'an app of another version goes nowhere: the page says so, and both buttons can be pressed again',
      (await until(() => says(page, 'Sign-in didn’t work. Try again.'), 5_000)) &&
        !(await google.isDisabled()) &&
        !(await page.getByRole('button', { name: 'Continue with Apple' }).isDisabled()) &&
        ends.length === 0 &&
        (await page.evaluate(() => window.sameLoad)),
      await page.locator('body').innerText(),
    )
    version = 1
    await google.click()
    check(
      where,
      'cancelling at the provider closes the sheet over the same page, which says so',
      (await until(() => says(page, 'Sign-in was cancelled.'), 10_000)) && (await page.evaluate(() => window.sameLoad)),
      await page.locator('body').innerText(),
    )
    choice = 'agree'
    await google.click()
    check(
      where,
      'agreeing opens the app, live, where the person was',
      (await until(() => canAdd(page), 15_000)) &&
        (await says(page, rowOf(ANA))) &&
        new URL(page.url()).pathname === '/transactions',
      `${page.url()}; ${await page.locator('body').innerText()}`,
    )
    check(
      where,
      'both trips ended at the address only the app takes on this machine',
      ends.length === 2 && ends.every((end) => end.startsWith('keel-dev:/signed-in?')),
      `${ends.length} ended`,
    )
    check(
      where,
      'the page never left the site, nor had anything of a trip in its address',
      visited.every((address) => address.startsWith(`${site.origin}/transactions`) && !address.includes('#')),
      visited.join(', '),
    )
    const { surface } = signIn.db.prepare('SELECT surface FROM sessions').get() ?? {}
    check(where, "the session is the iPhone app's", surface === 'ios', `${surface}`)
  } finally {
    await context.close()
    await own.close()
  }
}

/**
 * Ana signs out, and Ben signs in on the same browser while the answer to who is signed in is held. Nothing of Ana's is
 * shown at any moment, in this tab or in another left open on the screen, and the browser no longer names her before
 * anything asks.
 */
async function ownSignInOneAfterAnother(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, one person after another with a slow answer`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  await context.addInitScript((row) => {
    window.rowSeen = false
    const look = () => (window.rowSeen ||= document.body?.innerText.includes(row) ?? false)
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true })
  }, rowOf(ANA))
  const page = await context.newPage()
  try {
    const ana = await openAs(own, context, page, ANA)
    await signIn.endSessions('signed-out')
    await page.getByRole('button', { name: 'Refresh data' }).click()
    check(
      where,
      'signed out, the screen says so',
      await until(() => says(page, 'You’re signed out.'), 10_000),
      await page.locator('body').innerText(),
    )
    const left = await context.newPage()
    await left.goto(`${site.origin}/`)
    await until(() => says(left, 'Sign in to Keel'), 10_000)

    signIn.person = BEN
    serveLedgerParts(site, ledgerOf(BEN), BEN.sub)
    const release = site.hold('/api/access/status')
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await atProvider(page, 'google')
    await page.locator('#agree').click()
    await page.waitForURL((url) => url.origin === site.origin, { timeout: 10_000 })
    await page.waitForTimeout(3_000)
    const noted = await page.evaluate(() => localStorage.getItem('keel:account'))
    check(where, 'redeemed, the browser no longer names the person before', noted !== ana, `${noted}`)
    check(where, 'and while the answer is held nothing of hers is shown', !(await says(page, rowOf(ANA))))
    release()
    check(
      where,
      'the app opens for the second person',
      (await until(() => says(page, rowOf(BEN)), 10_000)) && (await until(() => canAdd(page), 10_000)),
      await page.locator('body').innerText(),
    )
    check(where, 'and the first person’s row was never on that page', !(await page.evaluate(() => window.rowSeen)))
    check(
      where,
      'the tab left open on the screen follows by itself',
      await until(() => says(left, rowOf(BEN)), 10_000),
      await left.locator('body').innerText(),
    )
    check(where, 'and never showed her row either', !(await left.evaluate(() => window.rowSeen)))
  } finally {
    await context.close()
    await own.close()
  }
}

/**
 * What moves and what must not on the sign-in screen. The mark plays on a press as it does beside the app's name, and goes
 * nowhere; nothing that comes or goes under it moves it; and the word that there is no network is in the app's own notice
 * box, with text that reads against it. No frame is sampled: the press's animations are paused and set by hand.
 */
async function ownSignInMarkAndBox(
  browser,
  engine,
) {
  const own = await startOwnSignIn()
  const { site } = own
  const LOGO = 'Replay the logo animation'
  const OFFLINE = 'Connect to the internet to sign in.'
  /** WebKit has no way to be told there is no network, so the page is told, as the browser would. */
  const setOnline = (
    page,
    online,
  ) =>
    page.evaluate((value) => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })
      window.dispatchEvent(new Event(value ? 'online' : 'offline'))
    }, online)
  /** The notice box `words` are in, as it is drawn. */
  const boxOf = (words) =>
    words.evaluate((text) => {
      const el = text.parentElement.parentElement
      // Through a canvas, since a mixed colour is not read back as red, green and blue.
      const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const rgb = (color) => {
        paint.fillStyle = color
        paint.fillRect(0, 0, 1, 1)
        return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3)
      }
      const light = (color) => {
        const [r, g, b] = rgb(color).map((c) => (c / 255 <= 0.03928 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const style = getComputedStyle(el)
      const [over, under] = [light(getComputedStyle(text).color), light(style.backgroundColor)].sort((a, b) => b - a)
      const probe = document.createElement('i')
      probe.style.cssText = 'background: var(--exp-warning-surface); border: 1px solid var(--exp-warning-border)'
      document.body.append(probe)
      const wanted = getComputedStyle(probe)
      const same =
        [style.backgroundColor, style.borderColor].join() === [wanted.backgroundColor, wanted.borderColor].join()
      probe.remove()
      const edge = el.getBoundingClientRect()
      const lines = [...el.querySelectorAll('p')].flatMap((line) => {
        const range = document.createRange()
        range.selectNodeContents(line)
        return [...range.getClientRects()]
      })
      const [wordsLeft, wordsRight] = [Math.min(...lines.map((l) => l.left)), Math.max(...lines.map((l) => l.right))]
      const button = document.querySelector('main button[data-provider="google"]').getBoundingClientRect()
      const logo = document.querySelector('main button[data-provider="google"] img').getBoundingClientRect()
      const icon = el.querySelector('svg')?.getBoundingClientRect()
      const middle = ({ left, right }) => (left + right) / 2
      return {
        asWide: Math.abs(edge.left - button.left) <= 1 && Math.abs(edge.right - button.right) <= 1,
        off: Math.round(Math.abs((wordsLeft + wordsRight) / 2 - middle(edge))),
        iconGap: icon ? Math.round(wordsLeft - icon.right) : null,
        iconOffLogo: icon ? Math.round(Math.abs(middle(icon) - middle(logo))) : null,
        same,
        contrast: Math.round(((over + 0.05) / (under + 0.05)) * 10) / 10,
        inside: edge.left >= 0 && edge.right <= innerWidth && text.scrollWidth <= text.clientWidth + 1,
        wide: document.documentElement.scrollWidth > innerWidth,
        region: el.closest('[role="status"]') === document.querySelector('main [role="status"]'),
      }
    })
  const settled = (page) =>
    page.waitForFunction(
      (name) => document.querySelector(`button[aria-label="${name}"]`)?.getAnimations({ subtree: true }).length === 0,
      LOGO,
    )
  try {
    for (const [width, colorScheme, reducedMotion] of [
      [320, 'light', 'no-preference'],
      [375, 'dark', 'no-preference'],
      [1280, 'light', 'reduce'],
    ]) {
      const still = reducedMotion === 'reduce'
      const where = `${engine}, the sign-in screen at ${width}px, ${colorScheme}${still ? ', less motion' : ''}`
      const context = await browser.newContext({ viewport: { width, height: 700 }, colorScheme, reducedMotion })
      const page = await context.newPage()
      const release = site.hold('/api/auth/ways')
      await page.goto(`${site.origin}/`)
      const mark = page.getByRole('button', { name: LOGO })
      await mark.waitFor({ timeout: 10_000 })
      await openingGone(page)
      await settled(page)
      // What the worker fetches to install would count as asked for by the press.
      await controlled(page)
      const place = async () => JSON.stringify(await mark.boundingBox())
      const at = await place()
      release()
      await until(async () => !(await page.getByRole('button', { name: 'Continue with Apple' }).isDisabled()), 10_000)
      check(where, 'the mark stays where it is when the buttons come on', (await place()) === at, await place())

      const requests = site.state.requests.length
      const press = await mark.evaluate(async (button) => {
        const egg = button.querySelector('g > path')
        const pose = () => {
          const { x, y, width: w, height: h } = egg.getBoundingClientRect()
          return [x, y, w, h, Number(getComputedStyle(egg).opacity) * 10].map((n) => Math.round(n * 10) / 10)
        }
        const rest = pose()
        button.click()
        // React applies the press in a microtask, before the next frame is drawn.
        await Promise.resolve()
        const animations = button.getAnimations({ subtree: true })
        for (const animation of animations) animation.pause()
        const poses = [0, 250, 600].map((time) => {
          for (const animation of animations) animation.currentTime = time
          return pose()
        })
        for (const animation of animations) animation.finish()
        return { rest, poses, count: animations.length }
      })
      if (still) check(where, 'a press on the mark moves nothing', press.count === 0, `${press.count} animations`)
      else {
        const [first, leadIn, swinging] = press.poses.map(String)
        check(
          where,
          'a press on the mark plays the app’s own replay, from where it rests',
          press.count === 4 && first === String(press.rest) && leadIn !== first && swinging !== leadIn,
          JSON.stringify(press),
        )
      }
      await settled(page)
      check(
        where,
        'and goes nowhere, asks for nothing, and leaves the mark where it was',
        page.url() === `${site.origin}/` && site.state.requests.length === requests && (await place()) === at,
        `${page.url()}; ${site.state.requests.length - requests} requests; ${await place()}`,
      )

      await setOnline(page, false)
      const words = page.getByText(OFFLINE)
      await words.waitFor({ timeout: 5_000 })
      await nothingMoves(page)
      const box = await boxOf(words)
      check(
        where,
        'offline is said in the app’s notice colours, readable, whole, and in the region read aloud',
        box.same && box.contrast >= 4.5 && box.inside && !box.wide && box.region,
        JSON.stringify(box),
      )
      check(
        where,
        'in a box as wide as the buttons, its words in the middle, the icon clear of them and over the logos',
        // On the narrowest phones the icon goes to the edge of the box, to leave its words one line.
        box.asWide && box.off <= 1 && box.iconGap >= 4 && (width < 360 || box.iconOffLogo <= 1),
        JSON.stringify(box),
      )
      check(where, 'and the box does not move the mark', (await place()) === at, await place())
      await setOnline(page, true)
      check(where, 'and goes with the network back', await until(async () => (await words.count()) === 0, 5_000))

      // Any other line, here the longest of those that say why the person is there.
      await page.evaluate(() => {
        localStorage.setItem('keel:account', '')
        localStorage.setItem('keel:ended-why', 'everywhere')
      })
      await page.reload()
      const why = page.getByText('You were signed out on all your devices.')
      await why.waitFor({ timeout: 10_000 })
      await openingGone(page)
      await nothingMoves(page)
      const other = await boxOf(why)
      check(
        where,
        'any other line is in the same box, readable and whole, with no icon',
        other.same &&
          other.contrast >= 4.5 &&
          other.inside &&
          !other.wide &&
          other.region &&
          other.asWide &&
          other.off <= 1 &&
          other.iconGap === null,
        JSON.stringify(other),
      )
      await context.close()
    }
  } finally {
    await own.close()
  }
}

/**
 * Each of the two buttons opens its own account, so neither may ever move: a second tap at the same spot must not start the
 * other one. Where they are is written down on every frame, from the first one they are on, while messages of one row, of
 * two and the longest come, change and go; and presses are made at one point of the screen as a message comes in and goes.
 */
async function ownSignInButtonsHoldStill(
  browser,
  engine,
) {
  const own = await startOwnSignIn()
  const { site } = own
  try {
    for (const { name, width, css = '', colorScheme = 'light', lateFont = false } of [
      { name: '320px', width: 320 },
      // Where a message breaks into other rows in the device's font than in the app's.
      { name: '360px', width: 360 },
      { name: '360px, the app’s font coming late', width: 360, lateFont: true },
      {
        name: '320px in Verdana with larger text',
        width: 320,
        css: 'html{font-size:125%!important}*{font-family:Verdana,sans-serif!important}',
      },
      { name: '375px, dark', width: 375, colorScheme: 'dark' },
      {
        name: '375px in Verdana with text twice the size',
        width: 375,
        css: 'html{font-size:200%!important}*{font-family:Verdana,sans-serif!important}',
      },
      { name: '1280px', width: 1280 },
    ]) {
      const where = `${engine}, the sign-in buttons at ${name}`
      // No worker: in WebKit it sends the page's requests itself, where the answers below do not reach.
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme,
        serviceWorkers: 'block',
      })
      await context.addInitScript((rules) => {
        // Before the app's own scripts, which run once the page has been read.
        document.addEventListener('readystatechange', () => {
          if (document.readyState !== 'interactive') return
          // A sheet, since the page's policy stops a `<style>`.
          const style = new CSSStyleSheet()
          style.replaceSync(rules)
          document.adoptedStyleSheets.push(style)
        })
        window.places = new Set()
        const look = () => {
          const both = ['apple', 'google'].map((p) => document.querySelector(`[data-provider="${p}"]`))
          // On the page and not in the window, which is scrolled to reach a button under a long message.
          const place = ({ x, y, width: w, height: h }) =>
            [x + scrollX, y + scrollY, w, h].map((n) => Math.round(n * 2) / 2).join()
          if (both.every(Boolean)) window.places.add(both.map((b) => place(b.getBoundingClientRect())).join(' and '))
          requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      }, css)
      const page = await context.newPage()
      let sendFont = () => undefined
      if (lateFont) {
        const sent = new Promise((resolve) => (sendFont = resolve))
        await context.route('**/*.woff2', (route) => sent.then(() => route.continue()))
      }
      const started = []
      let answer = 429
      await page.route('**/api/auth/start', (route) => {
        started.push(route.request().postDataJSON().provider)
        return answer === 0 ? route.abort() : route.fulfill({ status: answer, json: {} })
      })
      const places = () => page.evaluate(() => [...window.places])
      const line = page.locator('main [role="status"]').first()
      /** The middle of a button that is in the window: a press by position reaches nothing below its edge. */
      const middle = async (provider) => {
        const button = page.locator(`[data-provider="${provider}"]`)
        await button.scrollIntoViewIfNeeded()
        const { x, y, width: w, height: h } = await button.boundingBox()
        return [x + w / 2, y + h / 2]
      }
      /** Waits until the box has come in or gone, or never had to. */
      const boxSettled = () =>
        page.waitForFunction(
          () => document.querySelector('main [role="status"]').getAnimations({ subtree: true }).length === 0,
        )
      const shows = async (words) => {
        const came = await until(async () => (await line.getByText(words).count()) > 0, 10_000)
        if (!came) check(where, `"${words}" is shown`, false, await page.locator('body').innerText())
      }

      /** Waits for `words` and holds their box part way in, so that the next press is made with it there. Its height then. */
      const halfWayIn = async (words) => {
        const held = await page
          .waitForFunction(
            (text) => {
              const region = document.querySelector('main [role="status"]')
              if (!region?.textContent.includes(text)) return false
              for (const box of region.getAnimations({ subtree: true })) {
                box.pause()
                box.currentTime = 60
              }
              return { height: region.getBoundingClientRect().height }
            },
            words,
            { polling: 'raf', timeout: 10_000 },
          )
          .catch(() => null)
        if (held === null) check(where, `"${words}" is shown`, false, await page.locator('body').innerText())
        return held === null ? null : (await held.jsonValue()).height
      }

      await page.goto(`${site.origin}/`, { waitUntil: 'commit' })
      await page.locator('[data-provider="google"]').waitFor({ timeout: 10_000 })
      await openingGone(page)
      await page.locator('[data-provider="google"][aria-disabled="false"]').waitFor({ timeout: 10_000 })
      const google = await middle('google')
      if (lateFont) {
        sendFont()
        await page.evaluate(() => document.fonts.load(`600 1rem ${getComputedStyle(document.body).fontFamily}`))
      }
      // Not where this check sets every font itself.
      if (!css.includes('font-family')) {
        const set = await page.evaluate(() => {
          const font = (element) => getComputedStyle(element).fontFamily
          // Through an element, since a browser may write a family in its own way.
          const named = (token) => {
            const probe = document.body.appendChild(document.createElement('i'))
            probe.style.fontFamily = `var(${token})`
            const family = font(probe)
            probe.remove()
            return family
          }
          return {
            heading: font(document.querySelector('h1')),
            buttons: [...document.querySelectorAll('[data-provider]')].map(font),
            app: named('--font-sans'),
            device: named('--font-device'),
          }
        })
        check(
          where,
          `the two buttons are in the device’s font, the words in ${lateFont ? 'the one the screen opened in' : 'the app’s'}`,
          set.app !== set.device &&
            set.buttons.every((family) => family === set.device) &&
            set.heading === (lateFont ? set.device : set.app),
          JSON.stringify(set),
        )
      }
      // Each press is made while the box of the message before it is held part way in.
      for (const [status, words] of [
        [429, 'Too many attempts.'],
        [503, 'Google sign-in isn’t working right now.'],
        [500, 'Something went wrong in Keel.'],
        [0, 'Can’t reach Keel.'],
      ]) {
        answer = status
        await page.mouse.click(...google)
        const height = await halfWayIn(words)
        check(
          where,
          `a message half way in (${status || 'no answer'}) has moved nothing`,
          (await places()).length === 1,
          `${height}; ${(await places()).join(' / ')}`,
        )
      }
      await page.mouse.click(...google)
      await until(() => started.length === 5, 5_000)
      check(
        where,
        'five presses at one spot start Google five times',
        started.join() === Array(5).fill('google').join(),
        started.join(),
      )
      await shows('Can’t reach Keel.')

      const setOnline = (online) =>
        page.evaluate((value) => {
          Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })
          window.dispatchEvent(new Event(value ? 'online' : 'offline'))
        }, online)
      const apple = await middle('apple')
      await setOnline(false)
      await shows('You’re offline.')
      await boxSettled()
      await setOnline(true)
      // The press is made as soon as it counts, which is while the box is on its way out.
      await page.waitForFunction(
        () => document.querySelector('[data-provider="apple"]').getAttribute('aria-disabled') === 'false',
        null,
        { polling: 'raf' },
      )
      await page.mouse.click(...apple)
      await until(() => started.length === 6, 5_000)
      check(where, 'a press as the offline box goes starts the one under it', started[5] === 'apple', started.join())
      const first = await places()
      check(
        where,
        'neither button moved while messages of every kind came and went',
        first.length === 1,
        first.join(' / '),
      )

      for (const [why, words] of [
        ['cancelled', 'Sign-in was cancelled.'],
        ['different-account', 'This email address already has a Keel account'],
      ]) {
        await page.evaluate(() => {
          const trip = { verifier: crypto.randomUUID(), provider: 'google', startedAt: Date.now(), where: '/' }
          sessionStorage.setItem('keel:sign-in', JSON.stringify(trip))
        })
        await page.goto(`${site.origin}/?${why}#sign-in-error=${why}`)
        await shows(words)
        await openingGone(page)
        await page.locator('[data-provider="google"][aria-disabled="false"]').waitFor({ timeout: 10_000 })
        answer = 429
        const before = started.length
        await page.mouse.click(...(await middle('google')))
        await until(() => started.length > before, 5_000)
        check(
          where,
          `a press on Google under "${words}" starts Google`,
          started.slice(before).join() === 'google',
          started.slice(before).join(),
        )
        await shows('Too many attempts.')
        await boxSettled()
        const seen = await places()
        check(
          where,
          `nor from the page opening with "${words}" to the next message`,
          seen.length === 1,
          seen.join(' / '),
        )
      }
      await context.close()
    }
  } finally {
    await own.close()
  }
}

/**
 * The same two buttons in the window and not on the page: with large text or a zoomed page the screen is taller than the
 * window, and a page that gets shorter is scrolled back by the browser, with the buttons under a finger. So where they are
 * in the window is written down on every frame while a press is made, waits and is answered, from several places the page
 * can be scrolled to, and the page may neither change its height nor be scrolled by anything but this check.
 *
 * `inSheet`: the same in the sheet that signs in again over a saved copy, where the sheet is what scrolls.
 */
async function buttonsHoldStillScrolled(
  browser,
  engine,
  inSheet,
) {
  const own = await startOwnSignIn()
  const { site } = own
  try {
    for (const { name, width, height, text = 100, deviceScaleFactor = 1 } of [
      // A zoomed page is a smaller window of larger pixels.
      { name: 'a 375px phone at 150% zoom', width: 250, height: 442, deviceScaleFactor: 3 },
      { name: 'a 1280px screen at 200% zoom', width: 640, height: 400, deviceScaleFactor: 2 },
      { name: '320px with text at 150%', width: 320, height: 568, text: 150 },
      { name: '375px with text at 200%', width: 375, height: 667, text: 200 },
    ]) {
      const where = `${engine}, the buttons ${inSheet ? 'of the sheet' : 'in the window'}, ${name}`
      // No worker: in WebKit it sends the page's requests itself, where the answers below do not reach.
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor,
        serviceWorkers: 'block',
      })
      await context.addInitScript(
        ([size, sheet]) => {
          window.scroller = () => (sheet ? document.querySelector('[role="dialog"]') : document.scrollingElement)
          document.addEventListener('readystatechange', () => {
            if (document.readyState !== 'interactive') return
            // A sheet, since the page's policy stops a `<style>`.
            const style = new CSSStyleSheet()
            style.replaceSync(`html { font-size: ${size}% !important; }`)
            document.adoptedStyleSheets.push(style)
          })
          const round = (n) => Math.round(n * 2) / 2
          const look = () => {
            const buttons = [...document.querySelectorAll('[data-provider]')].map((b) => b.getBoundingClientRect().y)
            const { scrollHeight = 0, scrollTop = 0 } = window.scroller() ?? {}
            const page = `page ${scrollHeight}, scrolled ${round(scrollTop)}`
            window.inWindow?.add([`buttons at ${buttons.map(round).join(' and ')}`, page].join(', '))
            window.ofPage?.add(page)
            requestAnimationFrame(look)
          }
          requestAnimationFrame(look)
        },
        [text, inSheet],
      )
      const page = await context.newPage()
      const started = []
      let answer = () => undefined
      await page.route('**/api/auth/start', async (route) => {
        started.push(route.request().postDataJSON().provider)
        await new Promise((resolve) => (answer = resolve))
        await route.fulfill({ status: 429, json: {} })
      })
      let ways = ['apple', 'google']
      await page.route('**/api/auth/ways', (route) => route.fulfill({ json: { providers: ways } }))
      const ready = () => page.locator('[data-provider="google"][aria-disabled="false"]').waitFor({ timeout: 10_000 })
      const line = page.locator(`${inSheet ? '[role="dialog"]' : 'main'} [role="status"]`).first()
      const says = (words) => until(async () => (await line.getByText(words).count()) > 0, 10_000)
      const open = async () => {
        await page.goto(`${site.origin}/`)
        await openingGone(page)
        if (inSheet) await openSheet(page)
      }
      const scrollable = () => page.evaluate(() => window.scroller().scrollHeight - window.scroller().clientHeight)
      const scrollTo = (to) => page.evaluate((y) => window.scroller().scrollTo(0, y), to)
      if (inSheet) {
        own.signIn.setFree(true)
        await own.as(context, ANA)
        await page.goto(`${site.origin}/`)
        // The row first: looking for the copy before the app has made its store would make an empty one.
        await until(() => says(page, rowOf(ANA)), 10_000)
        await until(async () => (await savedKeys(page)).length === 1, 10_000)
        own.signIn.loseSessions()
      }
      const googleInWindow = async () => {
        const { x, y, width: w, height: h } = await page.locator('[data-provider="google"]').boundingBox()
        return y + h / 2 > 4 && y + h / 2 < height - 4 ? [x + w / 2, y + h / 2] : null
      }

      let tried = 0
      for (const part of [0.25, 0.5, 0.75, 1]) {
        await open()
        await ready()
        await scrollTo(Math.round((await scrollable()) * part))
        const spot = await googleInWindow()
        if (spot === null) continue
        tried += 1
        started.length = 0
        await page.evaluate(() => (window.inWindow = new Set()))
        await page.mouse.click(...spot)
        await until(() => started.length === 1, 5_000)
        // While it opens the buttons are off, so this one starts nothing, wherever it lands.
        await page.mouse.click(...spot)
        answer()
        await says('Too many attempts.')
        await ready()
        await page.mouse.click(...spot)
        await until(() => started.length === 2, 5_000)
        answer()
        await ready()
        const seen = await page.evaluate(() => [...window.inWindow])
        check(
          where,
          `scrolled ${part * 100}% of the way, taps at one spot start Google only, and nothing moves`,
          started.join() === 'google,google' && seen.length === 1,
          `${started.join()}; ${seen.join(' / ')}`,
        )
      }
      check(
        where,
        'the page is taller than the window, and Google was in it',
        tried > 0 && (await scrollable()) > 0,
        `${tried}`,
      )

      // The server offers nothing, and then both after all.
      ways = []
      await open()
      await page.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 10_000 })
      await scrollTo(await scrollable())
      await page.evaluate(() => (window.ofPage = new Set()))
      ways = ['apple', 'google']
      await page.getByRole('button', { name: 'Try again' }).evaluate((button) => button.click())
      await ready()
      await page.waitForFunction(() => window.ofPage.size > 0)
      const pages = await page.evaluate(() => [...window.ofPage])
      check(where, 'nor does the page when Try again brings the buttons', pages.length === 1, pages.join(' / '))
      await context.close()
    }
  } finally {
    await own.close()
  }
}

const ownSignInButtonsHoldStillScrolled = (
  browser,
  engine,
) => buttonsHoldStillScrolled(browser, engine, false)

const ownSignInSheetButtonsHoldStill = (
  browser,
  engine,
) => buttonsHoldStillScrolled(browser, engine, true)

/** Opens the sheet that signs in again from the notice, and waits until its buttons can be pressed or it offers none. */
async function openSheet(page) {
  await page.getByRole('button', { name: /^Sign in again:/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Sign in again' })
  await sheet.waitFor({ timeout: 10_000 })
  await sheet
    .locator('[data-provider="google"][aria-disabled="false"]')
    .or(sheet.getByRole('button', { name: 'Try again' }))
    .first()
    .waitFor({ timeout: 10_000 })
}

/** Presses Google in the sheet or on the screen and agrees there as `who`. Returns once the page is back. */
async function signInWithGoogle(
  own,
  page,
  who,
) {
  own.signIn.person = who
  serveLedgerParts(own.site, ledgerOf(who), who.sub)
  await page.locator('[data-provider="google"]').click()
  await atProvider(page, 'google')
  await page.locator('#agree').click()
  await page.waitForURL((url) => url.origin === own.site.origin, { timeout: 10_000 })
}

/** A context whose pages remember whether Ana's row was ever on them, even for a frame, since they were loaded. */
const watchRows = (context) =>
  context.addInitScript((row) => {
    window.rowSeen = false
    const look = () => (window.rowSeen ||= document.body?.innerText.includes(row) ?? false)
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true })
  }, rowOf(ANA))

async function watchedContext(browser) {
  const context = await browser.newContext()
  await watchRows(context)
  return context
}

/**
 * Ana's session has run out and her copy is open when Ben signs in over it. In no order of the cookie, the note of whose
 * session it is, a slow answer, a page that is loaded again and a second tab is her ledger shown or kept as his.
 */
async function ownSignInOverSomeonesCopy(
  browser,
  engine,
) {
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const rowSeen = (page) => page.evaluate(() => window.rowSeen)
  /** Ana's copy, open with the notice up, in one tab or two. */
  const onCopy = async (tabs) => {
    const context = await watchedContext(browser)
    const page = await context.newPage()
    await openAs(own, context, page, ANA)
    signIn.loseSessions()
    const pages = [page]
    for (let i = 1; i < tabs; i++) pages.push(await context.newPage())
    for (const each of pages) {
      await each.goto(`${site.origin}/`)
      await until(() => says(each, SIGN_IN_ENDED), 10_000)
      await openingGone(each)
    }
    return { context, pages }
  }
  try {
    {
      const where = `${engine}, signing in over someone's copy, with a slow answer`
      const { context, pages } = await onCopy(2)
      const [page, left] = pages
      await openSheet(page)
      check(where, 'the sheet is over the copy', await says(page, rowOf(ANA)))
      const release = site.hold('/api/access/status')
      await signInWithGoogle(own, page, BEN)
      await page.waitForTimeout(ACCESS_ANSWER_MS + 1_000)
      check(where, 'while the answer is held her row is not shown', !(await rowSeen(page)))
      check(
        where,
        'and the tab left open on her copy has taken it down',
        await until(async () => !(await says(left, rowOf(ANA))), 5_000),
        await left.locator('body').innerText(),
      )
      release()
      check(
        where,
        'both tabs open for the second person',
        (await until(() => says(page, rowOf(BEN)), 10_000)) && (await until(() => says(left, rowOf(BEN)), 10_000)),
        `${await page.locator('body').innerText()} | ${await left.locator('body').innerText()}`,
      )
      check(where, 'her row was never on the page that signed in', !(await rowSeen(page)))
      check(
        where,
        'and the one copy on the device is his',
        (await until(async () => (await savedKeys(page)).length === 1, 5_000)) &&
          (await savedKeys(page)).join() !== 'ledger:' &&
          (await page.evaluate(() => `ledger:${localStorage.getItem('keel:account')}`)) ===
            (await savedKeys(page)).join(),
        (await savedKeys(page)).join(', '),
      )
      await context.close()
    }
    {
      // The cookie has changed, and the page that signs in has not heard yet: a second tab is opened just then, and after it
      // the first is loaded again.
      const where = `${engine}, signing in over someone's copy, before the answer has come`
      const { context, pages } = await onCopy(1)
      const [page] = pages
      const noted = () => page.evaluate(() => localStorage.getItem('keel:account'))
      const ana = await noted()
      await openSheet(page)
      const release = site.hold('/api/auth/redeem')
      await signInWithGoogle(own, page, BEN)
      await until(() => page.evaluate(() => localStorage.getItem('keel:signing-in') !== null), 10_000)
      await own.as(context, BEN)
      const releaseStatus = site.hold('/api/access/status')
      const other = await context.newPage()
      await other.goto(`${site.origin}/`)
      await other.waitForTimeout(ACCESS_ANSWER_MS + 1_500)
      check(
        where,
        'the browser still names the first person, and a second tab does not open her copy for the second',
        (await noted()) === ana && !(await rowSeen(other)),
        `${await noted()}; ${await other.locator('body').innerText()}`,
      )
      await page.goto(`${site.origin}/`)
      await page.waitForTimeout(ACCESS_ANSWER_MS + 1_500)
      check(
        where,
        'nor does the first, loaded again',
        !(await rowSeen(page)),
        `${await noted()}; ${await page.locator('body').innerText()}`,
      )
      releaseStatus()
      release()
      check(
        where,
        'and the app opens for him',
        (await until(() => says(page, rowOf(BEN)), 10_000)) && !(await rowSeen(page)),
        await page.locator('body').innerText(),
      )
      await context.close()
    }
  } finally {
    await own.close()
  }
}

/**
 * Two tabs come back from a sign-in together. One has begun to read its ledger when the other starts to finish its own,
 * and until that is over it may not read: whose session it is can change. It goes on by itself once it is known, whoever
 * the other tab signed in and however that went.
 */
async function ownSignInTwoTabsAtOnce(
  browser,
  engine,
) {
  const redeem = '/api/auth/redeem'
  const finishes = async ({ release }) => release()
  const ends = [
    { how: 'the other finishes', who: ANA, end: finishes },
    { how: 'the other signs in someone else', who: BEN, end: finishes },
    {
      how: 'the other fails',
      who: ANA,
      end: async ({ site, release }) => {
        site.state.failing.set(redeem, 500)
        release()
      },
    },
    { how: 'the other is closed', who: ANA, end: async ({ other }) => other.close() },
  ]
  for (const { how, who, end } of ends) {
    const where = `${engine}, two tabs signing in at once, ${how}`
    const own = await startOwnSignIn()
    const { site } = own
    const context = await browser.newContext()
    try {
      const [first, other] = [await context.newPage(), await context.newPage()]
      // Who a tab signs in is settled as it reaches the provider.
      for (const [page, person] of [
        [first, ANA],
        [other, who],
      ]) {
        own.signIn.person = person
        await page.goto(`${site.origin}/`)
        await page.locator('[data-provider="google"][aria-disabled="false"]').click({ timeout: 10_000 })
        await atProvider(page, 'google')
      }
      serveLedgerParts(site, ledgerOf(ANA), ANA.sub)
      const reads = () => site.state.requests.filter(({ path }) => path === '/api/expenses/reference').length
      const answerRead = site.hold('/api/expenses/reference')
      await first.locator('#agree').click()
      check(where, 'the first has begun to read its ledger', await until(() => reads() > 0, 10_000))
      const release = site.hold(redeem)
      await other.locator('#agree').click()
      const begun = () => first.evaluate(() => localStorage.getItem('keel:signing-in') !== null)
      check(where, 'and the other to finish its sign-in', await until(begun, 10_000))
      answerRead()
      const refused = await until(() => says(first, 'Not authenticated'), 1_000)
      check(where, 'the first does not say that it is not signed in', !refused)
      serveLedgerParts(site, ledgerOf(who), who.sub)
      await end({ site, other, release })
      check(
        where,
        'the first opens, with nothing pressed',
        await until(async () => (await canAdd(first)) && (await says(first, rowOf(who))), 25_000),
        await first.locator('body').innerText(),
      )
      const account = await first.evaluate(() => localStorage.getItem('keel:account'))
      check(where, 'for the person signed in last', account === own.accountOf(who), account)
    } finally {
      await context.close()
      await own.close()
    }
  }
}

/**
 * The same person signs in again in another tab. One left open on the copy comes back to life by itself, and one with a
 * half-typed form that could not be saved keeps it: the notice goes, and the same press on Save goes through.
 */
async function ownSignInAgainInAnotherTab(
  browser,
  engine,
) {
  const where = `${engine}, signing in again in another tab`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const form = await context.newPage()
  const NOT_SAVED = 'Not saved: your sign-in has ended.'
  try {
    await openAs(own, context, form, ANA)
    await openingGone(form)
    await form.getByRole('button', { name: 'Add transaction' }).first().click()
    const amount = form.locator('input[inputmode="decimal"]:visible').first()
    await amount.fill('12')
    signIn.loseSessions()
    const save = form.getByRole('dialog').getByRole('button', { name: 'Add transaction' })
    await save.click()
    check(where, 'a save after the end says so over the form', await until(() => says(form, NOT_SAVED), 5_000))
    check(where, 'once', (await form.getByText(NOT_SAVED).count()) === 1, `${await form.getByText(NOT_SAVED).count()}`)
    check(where, 'and keeps what was typed', (await amount.inputValue()) === '12')
    await save.scrollIntoViewIfNeeded()
    await nothingMoves(form)
    const reached = await save.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    })
    check(where, 'and the notice does not cover the Save button', reached)

    const left = await context.newPage()
    const page = await context.newPage()
    for (const each of [left, page]) {
      await each.goto(`${site.origin}/`)
      await until(() => says(each, SIGN_IN_ENDED), 10_000)
      await openingGone(each)
    }
    // The browser can hand the copy over after the notice is up: three tabs of the app ask it for theirs at once.
    check(
      where,
      'the one left open is on the copy',
      await until(() => says(left, rowOf(ANA)), 10_000),
      await left.locator('body').innerText(),
    )
    await openSheet(page)
    // The data is held back (from both: Chromium sends one request for the two), and every word on the tab that is left open is looked at until it comes.
    const release = site.hold('/api/expenses/reference')
    await left.evaluate(() => {
      window.blamed = false
      const look = () => (window.blamed ||= document.body.innerText.includes("Couldn't reach the server"))
      new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true })
    })
    const reads = () => site.state.requests.filter(({ path }) => path === '/api/expenses/reference').length
    const readsBefore = reads()
    await signInWithGoogle(own, page, ANA)
    check(
      where,
      'the one open on the copy asks for its data, with the notice gone and the copy still there',
      (await until(async () => !(await says(left, SIGN_IN_ENDED)), 10_000)) &&
        (await until(() => reads() > readsBefore, 10_000)) &&
        (await says(left, rowOf(ANA))) &&
        !(await canAdd(left)),
      await left.locator('body').innerText(),
    )
    release()
    check(where, 'the tab that signs in is live', await until(() => canAdd(page), 10_000))
    check(
      where,
      'the one open on the copy is too, with nothing pressed',
      // The notice is still on its way out when the app goes live.
      (await until(() => canAdd(left), 10_000)) && (await until(async () => !(await says(left, SIGN_IN_ENDED)), 5_000)),
      await left.locator('body').innerText(),
    )
    check(where, 'and never said that the server could not be reached', !(await left.evaluate(() => window.blamed)))
    check(
      where,
      'the notice over the form goes, and the form is as it was',
      (await until(async () => !(await says(form, NOT_SAVED)), 10_000)) && (await amount.inputValue()) === '12',
    )
    const stored = { ...demoDataset(new Date()).transactions[0], id: 99, amountCents: 1200, description: '' }
    site.state.api.set('/api/expenses/transactions', stored)
    const before = site.state.requests.length
    await save.click()
    check(
      where,
      'and the same press saves it',
      (await until(async () => (await form.getByRole('dialog').count()) === 0, 10_000)) &&
        site.state.requests.slice(before).some(({ path }) => path === '/api/expenses/transactions'),
      await form.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/**
 * The tab that signs the same person in again is closed while its cookie is already new and it has not heard. Keel opened
 * again lets them in with nothing pressed, and so does a tab left open on the copy; one with a form keeps it, and a save
 * the server takes ends the notice even when the question of who is signed in fails.
 */
async function ownSignInCutOff(
  browser,
  engine,
) {
  const where = `${engine}, signing in again, the tab closed before it has heard`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const NOT_SAVED = 'Not saved: your sign-in has ended.'
  try {
    const form = await context.newPage()
    await openAs(own, context, form, ANA)
    await openingGone(form)
    await form.getByRole('button', { name: 'Add transaction' }).first().click()
    const amount = form.locator('input[inputmode="decimal"]:visible').first()
    await amount.fill('12')
    signIn.loseSessions()
    const save = form.getByRole('dialog').getByRole('button', { name: 'Add transaction' })
    await save.click()
    await until(() => says(form, NOT_SAVED), 5_000)

    const [left, page] = [await context.newPage(), await context.newPage()]
    for (const each of [left, page]) {
      await each.goto(`${site.origin}/`)
      await until(() => says(each, SIGN_IN_ENDED), 10_000)
      await openingGone(each)
    }
    await openSheet(page)
    const release = site.hold('/api/auth/redeem')
    await signInWithGoogle(own, page, ANA)
    await until(() => left.evaluate(() => localStorage.getItem('keel:signing-in') !== null), 10_000)
    await page.close()
    await own.as(context, ANA)
    release()
    const again = await context.newPage()
    await again.goto(`${site.origin}/`)
    check(
      where,
      'Keel opened again is live by itself, and never says that it could not load',
      (await until(() => canAdd(again), 25_000)) && !(await says(again, 'Not authenticated')),
      await again.locator('body').innerText(),
    )
    check(
      where,
      'and so is the tab left open on the copy',
      await until(() => canAdd(left), 15_000),
      await left.locator('body').innerText(),
    )
    check(where, 'the form in the third is as it was', (await amount.inputValue()) === '12')

    // Once more, and now nobody can be asked: only the save itself can end the notice.
    await until(async () => !(await says(form, NOT_SAVED)), 15_000)
    signIn.loseSessions()
    await save.click()
    await until(() => says(form, NOT_SAVED), 5_000)
    site.state.failing.set('/api/access/status', 500)
    await own.as(context, ANA)
    const stored = { ...demoDataset(new Date()).transactions[0], id: 99, amountCents: 1200, description: '' }
    site.state.api.set('/api/expenses/transactions', stored)
    await save.click()
    check(
      where,
      'a save the server takes closes the form, and nothing says any more that it was not saved',
      (await until(async () => (await form.getByRole('dialog').count()) === 0, 10_000)) &&
        (await until(async () => !(await says(form, NOT_SAVED)), 2_000)),
      await form.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/** The sheet says what went wrong with a sign-in that came back, and closing it leaves the copy as it was. */
async function ownSignInAgainCancelled(
  browser,
  engine,
) {
  const where = `${engine}, signing in again, cancelled`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    await openAs(own, context, page, ANA)
    signIn.loseSessions()
    await page.goto(`${site.origin}/`)
    await until(() => says(page, SIGN_IN_ENDED), 10_000)
    await openingGone(page)
    await openSheet(page)
    await page.locator('[data-provider="google"]').click()
    await atProvider(page, 'google')
    await page.locator('#cancel').click()
    const sheet = page.getByRole('dialog', { name: 'Sign in again' })
    check(
      where,
      'the copy opens with the sheet over it, which says so',
      (await until(async () => (await sheet.getByText('Sign-in was cancelled.').count()) > 0, 10_000)) &&
        (await says(page, rowOf(ANA))),
      await page.locator('body').innerText(),
    )
    await openingGone(page)
    await sheet.getByRole('button', { name: 'Not now' }).click()
    check(where, 'Not now closes it', await until(async () => (await sheet.count()) === 0, 5_000))
    check(where, 'and the notice is still there', await says(page, SIGN_IN_ENDED))
  } finally {
    await context.close()
    await own.close()
  }
}

async function toAccount(page) {
  await openingGone(page)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('tab', { name: 'Account' }).click()
}

const pressSignOut = (page) => page.getByRole('button', { name: 'Sign out', exact: true }).click()
const toSignOutEverywhere = (page) => page.getByRole('button', { name: 'Sign out everywhere' }).click()
const pressSignOutEverywhere = (page) =>
  page.getByRole('alertdialog').getByRole('button', { name: 'Sign out everywhere' }).click()
/** Through the trip to the provider, as far as the last question. */
async function toLastQuestion(page) {
  await page.getByRole('button', { name: 'Delete account', exact: true }).first().click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Continue with Google' }).click()
  await page.locator('#agree').click()
  await page.getByRole('heading', { name: 'Delete your account now?', exact: true }).waitFor({ timeout: 15_000 })
  await openingGone(page)
}
const pressDelete = (page) =>
  page.getByRole('alertdialog').getByRole('button', { name: 'Delete account', exact: true }).click()

/** The ways to leave: how far the page goes before the last press, the press, what it sends, and what the next start says. */
const WAYS_OUT = [
  {
    what: 'signing out',
    prepare: () => Promise.resolve(),
    press: pressSignOut,
    path: '/api/auth/sign-out',
    line: 'You’re signed out.',
  },
  {
    what: 'signing out everywhere',
    prepare: toSignOutEverywhere,
    press: pressSignOutEverywhere,
    path: '/api/auth/sign-out-everywhere',
    line: 'You’re signed out.',
  },
  {
    what: 'deleting the account',
    prepare: toLastQuestion,
    press: pressDelete,
    path: '/api/account',
    line: 'This Keel account was deleted.',
  },
]

/** The browser takes the answer and its cookie, and the page never hears of it, unless its tab is told to (`hears`). */
const unheard = () => {
  const ask = window.fetch
  window.fetch = (
    url,
    init,
  ) => {
    const sent = ask(url, init)
    if (!/^\/api\/(account|auth\/sign-out(-everywhere)?)$/.test(String(url)) || (init?.method ?? 'GET') === 'GET')
      return sent
    if (sessionStorage.getItem('hears')) return sent
    return sent.then((answer) => {
      sessionStorage.setItem('answered', String(answer.status))
      return new Promise(() => undefined)
    })
  }
}
/** The processes of the browser that was started on `profile`, a folder only this run knows. */
const processesOf = (profile) =>
  execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n')
    .filter((line) => line.includes(`--user-data-dir=${profile}`))
    .map((line) => Number.parseInt(line, 10))
const answeredOk = (page) =>
  until(async () => (await page.evaluate(() => sessionStorage.getItem('answered')).catch(() => null)) === '200', 15_000)

/** Ana's ledger open in `context`, on the Account tab with everything done before the last press of `way`. */
async function aboutToLeave(
  own,
  context,
  way,
) {
  const page = await context.newPage()
  await openAs(own, context, page, ANA)
  own.signIn.person = ANA
  await toAccount(page)
  await way.prepare(page)
  return page
}

/** The next start with no network, and then with one: neither ever draws a row of Ana's, and nothing of it is kept. */
async function staysShut(
  where,
  { site },
  context,
  engine,
  line,
) {
  await goOffline(site, context, engine)
  const next = await context.newPage()
  await visit(next, site.origin, '/')
  const screen = await until(() => says(next, /You’re offline|Can’t reach Keel/), 15_000)
  const text = () => next.locator('body').innerText()
  check(where, 'the next start with no network says that, and opens nothing', screen, await text())
  check(where, 'and never draws a row of theirs', !(await next.evaluate(() => window.rowSeen)), await text())

  await comeBack(site, context, engine)
  await visit(next, site.origin, '/')
  check(where, 'with a network it says what was done', await until(() => says(next, line), 10_000), await text())
  check(where, 'without drawing a row either', !(await next.evaluate(() => window.rowSeen)), await text())
  const gone = async () => !(await savedKeys(next)).some((key) => key.startsWith('ledger:'))
  check(where, 'and nothing of the ledger is kept', await until(gone, 10_000), (await savedKeys(next)).join())
}

/** Runs `attempt` for each way to leave, each in a browser of its own against a site of its own. */
async function eachWayOut(
  browser,
  attempt,
) {
  for (const way of WAYS_OUT) {
    const own = await startOwnSignIn()
    const context = await watchedContext(browser)
    try {
      await attempt(way, own, context)
    } finally {
      await context.close()
      await own.close()
    }
  }
}

/**
 * Signing out or deleting the account, with the tab closed after the server has done it and before the page has heard. The
 * answer takes the cookie, so the next start is told what it is told of a session that ran out, which opens the saved
 * copy. Ana's rows must not be drawn again at any time, and nothing of hers stays once the server has been asked.
 */
const ownSignInLeftUnheard = (
  browser,
  engine,
) =>
  eachWayOut(browser, async (way, own, context) => {
    const where = `${engine}, ${way.what}, the tab closed before it heard`
    await context.addInitScript(unheard)
    const page = await aboutToLeave(own, context, way)
    await way.press(page)
    check(where, 'the server did it', await answeredOk(page))
    await page.close()
    await staysShut(where, own, context, engine, way.line)
  })

/**
 * As above with two more windows open on the ledger. One of them leaves too, and is told that nobody is signed in, which
 * must not pass for a session that ran out: that would open the copy.
 */
const ownSignInLeftSecondWindow = (
  browser,
  engine,
) =>
  eachWayOut(browser, async (way, own, context) => {
    const where = `${engine}, ${way.what} in a second window, after the first had signed out unheard`
    await context.addInitScript(unheard)
    const second = await aboutToLeave(own, context, way)
    await second.evaluate(() => {
      sessionStorage.setItem('hears', '1')
      // It is not to ask the server by itself when it is looked at again: its press is what it learns by.
      document.addEventListener('visibilitychange', (event) => event.stopImmediatePropagation(), true)
    })
    const [first, third] = [await context.newPage(), await context.newPage()]
    for (const page of [first, third]) {
      await page.goto(`${own.site.origin}/`)
      await until(() => says(page, rowOf(ANA)), 10_000)
    }
    await toAccount(first)
    await pressSignOut(first)
    check(where, 'the server did it', await answeredOk(first))
    await first.close()

    await way.press(second)
    const said = await until(() => says(second, /You’re signed out|You’ve been signed out/), 10_000)
    const text = await second.locator('body').innerText()
    check(where, 'the second says that they are signed out, and shows no ledger', said, text)
    check(where, 'and claims nothing more', !/on all your devices|was deleted/.test(text), text)
    const closed = await until(async () => !(await says(third, rowOf(ANA))), 10_000)
    check(where, 'a third window closes with it', closed, await third.locator('body').innerText())
    await second.close()
    await third.close()
    await staysShut(where, own, context, engine, /You’re signed out|You’ve been signed out/)
  })

/** As `ownSignInLeftUnheard`, in a browser that takes no more in the storage the note is written to. */
const ownSignInLeftStorageFull = (
  browser,
  engine,
) =>
  eachWayOut(browser, async (way, own, context) => {
    const where = `${engine}, ${way.what} with the storage full, the tab closed before it heard`
    await context.addInitScript(unheard)
    const page = await aboutToLeave(own, context, way)
    await page.evaluate(() => {
      for (let filler = 'x'.repeat(1 << 20), i = 0; filler; i++) {
        try {
          localStorage.setItem(`filler${i}`, filler)
        } catch {
          filler = filler.slice(0, filler.length >> 1)
        }
      }
    })
    await way.press(page)
    check(where, 'the server did it', await answeredOk(page))
    await page.close()
    // The note is not there to say why, so the screen says what it says of anyone who has to sign in.
    await staysShut(where, own, context, engine, 'Sign in to Keel')
  })

/** The tab closed while the request is on its way: the server gets it all the same, and the session ends. */
const ownSignInLeftCutOff = (
  browser,
  engine,
) =>
  eachWayOut(browser, async (way, own, context) => {
    const where = `${engine}, ${way.what}, the tab closed on the request`
    const { site, signIn } = own
    const live = () => signIn.db.prepare('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL').get().n
    const page = await aboutToLeave(own, context, way)
    const release = site.hold(way.path)
    const asked = () => site.state.requests.some((request) => request.path === way.path && request.method !== 'GET')
    await way.press(page)
    check(where, 'the request had left', await until(asked, 10_000))
    await page.close()
    await new Promise((resolve) => setTimeout(resolve, 500))
    check(where, 'and the server had done nothing yet', live() > 0)
    release()
    check(where, 'the session ends with the tab gone', await until(() => live() === 0, 5_000))
    await staysShut(where, own, context, engine, way.line)
  })

/**
 * The whole browser killed as soon as the server has done it. Chromium writes the storage the note is in to the disk up
 * to a minute late, so the next start finds only the note beside the copy. Chromium alone: a WebKit that was killed does
 * not open its profile again in Playwright.
 */
async function ownSignInLeftKilled(
  _browser,
  engine,
  tmp,
) {
  if (engine !== 'chromium') return
  for (const way of WAYS_OUT) {
    const where = `${engine}, ${way.what}, the browser killed before it heard`
    const own = await startOwnSignIn()
    const profile = mkdtempSync(join(tmp, 'profile-'))
    const open = async () => {
      const context = await chromium.launchPersistentContext(profile)
      await watchRows(context)
      await context.addInitScript(unheard)
      return context
    }
    const before = await open()
    let after = null
    try {
      const page = await aboutToLeave(own, before, way)
      await way.press(page)
      check(where, 'the server did it', await answeredOk(page))
      for (const pid of processesOf(profile)) process.kill(pid, 'SIGKILL')
      await before.close().catch(() => undefined)
      after = await open()
      await staysShut(where, own, after, engine, /Sign in to Keel/)
    } finally {
      await after?.close()
      await own.close()
    }
  }
}

/**
 * Signing out, here and everywhere, against the real routes: the page says it is over once the server has ended the
 * session and not before, and another device drops its copy the next time it connects.
 */
async function ownSignInSignOut(
  browser,
  engine,
) {
  const where = `${engine}, signing out`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const live = () => signIn.db.prepare('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL').get().n
  const context = await browser.newContext()
  const otherDevice = await browser.newContext()
  try {
    const page = await context.newPage()
    await openAs(own, context, page, ANA)
    const left = await context.newPage()
    await left.goto(`${site.origin}/`)
    await until(() => says(left, rowOf(ANA)), 10_000)
    const phone = await otherDevice.newPage()
    await openAs(own, otherDevice, phone, ANA)

    await toAccount(page)
    check(
      where,
      'the section says with what, and on how many devices',
      (await until(() => says(page, 'You’re signed in on 2 devices or browsers, this one included.'), 5_000)) &&
        (await says(page, 'Signed in with Google')) &&
        (await says(page, ANA.email)),
      await page.locator('body').innerText(),
    )
    const out = page.getByRole('button', { name: 'Sign out', exact: true })
    const places = async () => JSON.stringify([await out.boundingBox(), await everywhere.boundingBox()])
    const everywhere = page.getByRole('button', { name: 'Sign out everywhere' })
    const at = await places()
    site.state.failing.set('/api/auth/sign-out', 500)
    await out.click()
    check(
      where,
      'one that does not get through says that the person is still signed in, and ends nothing',
      (await until(() => says(page, 'You’re still signed in: Keel couldn’t be reached. Try again.'), 5_000)) &&
        live() === 2 &&
        (await savedKeys(page)).length === 1,
      `${live()}; ${await page.locator('body').innerText()}`,
    )
    check(where, 'and moves neither way out', (await places()) === at, `${at} then ${await places()}`)
    site.state.failing.delete('/api/auth/sign-out')
    await out.click()
    check(where, 'then it says so', await until(() => says(page, 'You’re signed out.'), 10_000))
    check(where, 'with the session ended on the server', live() === 1, `${live()}`)
    check(where, 'and the copy gone', await until(async () => (await savedKeys(page)).length === 0, 5_000))
    check(
      where,
      'the other tab closes with it and says the same',
      await until(() => says(left, 'You’re signed out.'), 10_000),
      await left.locator('body').innerText(),
    )
    check(where, 'and the other device goes on', (await says(phone, rowOf(ANA))) && (await canAdd(phone)))

    await openAs(own, context, page, ANA)
    await toAccount(page)
    await everywhere.click()
    const question = page.getByRole('alertdialog', { name: 'Sign out everywhere?' })
    await question.getByRole('button', { name: 'Sign out everywhere' }).click()
    check(
      where,
      'everywhere ends every session',
      (await until(() => says(page, 'You were signed out on all your devices.'), 10_000)) && live() === 0,
      `${live()}; ${await page.locator('body').innerText()}`,
    )
    check(where, 'another device keeps its copy until it connects', (await savedKeys(phone)).length === 1)
    await phone.goto(`${site.origin}/`)
    check(
      where,
      'and drops it then, with the line that says why',
      (await until(() => says(phone, 'You were signed out on all your devices.'), 10_000)) &&
        (await until(async () => (await savedKeys(phone)).length === 0, 5_000)),
      await phone.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await otherDevice.close()
    await own.close()
  }
}

/** The sheet, Settings and the question on narrow phones with a wide font and larger text: all of it can be read and reached. */
async function ownSignInAgainNarrow(
  browser,
  engine,
) {
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const LONG = { sub: 'stand-in-long', email: `${'a.long.name.'.repeat(4)}ana@example.com` }
  site.state.api.set('/api/capture-keys', { keys: [{ keyId: 'k', label: 'Phone', createdAt: '', lastUsedAt: null }] })
  try {
    for (const [width, size] of [
      [320, 125],
      [375, 200],
    ]) {
      const where = `${engine}, signing in again and out at ${width}px in Verdana with text at ${size}%`
      const context = await browser.newContext({ viewport: { width, height: 640 } })
      await context.addInitScript((percent) => {
        document.addEventListener('DOMContentLoaded', () => {
          // A sheet, since the page's policy stops a `<style>`.
          const wide = new CSSStyleSheet()
          wide.replaceSync(
            `html { font-size: ${percent}% !important; } * { font-family: Verdana, sans-serif !important; }`,
          )
          document.adoptedStyleSheets.push(wide)
        })
      }, size)
      const page = await context.newPage()
      /** What is cut off inside `root`, or past the edge of the window. */
      const cut = (root) =>
        root.evaluate((el) =>
          [...el.querySelectorAll('button, p, h2, li')]
            .filter((e) => getComputedStyle(e).visibility === 'visible')
            .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth)
            .map((e) => e.textContent),
        )
      const whole = async (
        what,
        root,
      ) => {
        const found = await cut(root)
        check(where, `nothing of ${what} is cut off or past the edge`, found.length === 0, found.join(' | '))
      }
      const reachable = async (
        what,
        root,
      ) => {
        const { top, taller, scrolls } = await root.evaluate((el) => ({
          top: el.getBoundingClientRect().top,
          taller: el.scrollHeight > el.clientHeight + 1,
          scrolls: getComputedStyle(el).overflowY === 'auto',
        }))
        check(where, `${what} starts on the screen, and scrolls when it is taller`, top >= 0 && (!taller || scrolls))
      }
      await openAs(own, context, page, LONG)
      await openingGone(page)
      // By the page and not by position: at this size of text the tab bar's last tab is past the edge of the window.
      await page
        .getByRole('button', { name: 'Settings' })
        .first()
        .evaluate((tab) => tab.click())
      await page.getByRole('tab', { name: 'Account' }).click()
      await until(() => says(page, LONG.email), 5_000)
      const card = page.locator('section', { hasText: LONG.email }).first()
      await whole('Settings, Account', card)
      await card.getByRole('button', { name: 'Sign out everywhere' }).click()
      const question = page.getByRole('alertdialog')
      await question.waitFor()
      await nothingMoves(page)
      await whole('the question', question)
      await reachable('the question', question)
      signIn.loseSessions()
      await page.goto(`${site.origin}/`)
      await until(() => says(page, SIGN_IN_ENDED), 10_000)
      await openingGone(page)
      await openSheet(page)
      const sheet = page.getByRole('dialog', { name: 'Sign in again' })
      await whole('the sheet', sheet)
      await reachable('the sheet', sheet)
      await context.close()
    }
  } finally {
    await own.close()
  }
}

/** The screen at 320 and 375 pixels with a wide font and larger text: every word is inside its box and the screen. */
async function ownSignInScreenNarrow(
  browser,
  engine,
) {
  const own = await startOwnSignIn()
  const { site } = own
  try {
    for (const width of [320, 375]) {
      const where = `${engine}, the sign-in screen at ${width}px in Verdana with larger text`
      const context = await browser.newContext({ viewport: { width, height: 640 } })
      await context.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          // A sheet, since the page's policy stops a `<style>`.
          const wide = new CSSStyleSheet()
          wide.replaceSync('html { font-size: 125% !important; } * { font-family: Verdana, sans-serif !important; }')
          document.adoptedStyleSheets.push(wide)
        })
      })
      const page = await context.newPage()
      await page.goto(`${site.origin}/`)
      await until(async () => (await providerButtons(page)).length === 2, 10_000)
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll('main button, main p, main h1')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth)
          .map((el) => el.textContent),
      )
      check(where, 'nothing is cut off or past the edge', cut.length === 0, cut.join(' | '))
      const wider = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
      check(where, 'and the page does not scroll sideways', !wider)
      await context.close()
    }
  } finally {
    await own.close()
  }
}

/** An account that may not write: read-only with the server read as ever, and told so by a write that is refused. */
async function ownSignInReadOnly(
  browser,
  engine,
) {
  const where = `${engine}, the app's own sign-in, an account that may not write`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } })
  const page = await context.newPage()
  const loads = countLoads(page)
  const refresh = () => page.getByRole('button', { name: 'Refresh data' }).click()
  try {
    const account = await openAs(own, context, page, ANA)
    check(
      where,
      'one that may is editable, with no line',
      (await until(() => canAdd(page), 10_000)) && !(await says(page, READ_ONLY)),
    )

    signIn.setFree(false)
    await page.getByRole('button', { name: 'Add transaction' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('Description').filter({ visible: true }).first().fill('Refused')
    await form
      .getByLabel(/^Amount/)
      .filter({ visible: true })
      .first()
      .fill('12.50')
    const from = loads.count
    await form
      .getByRole('button', { name: /^(Add|Save)( transaction)?$/ })
      .first()
      .click()
    check(
      where,
      'a write answered 402 says why, and the form stays with what is typed',
      (await until(() => says(page, 'Not saved: you don’t have a subscription.'), 10_000)) &&
        (await form.isVisible()) &&
        (await form.getByLabel('Description').filter({ visible: true }).first().inputValue()) === 'Refused',
      await page.locator('body').innerText(),
    )
    await form.getByRole('button', { name: 'Close' }).first().click()
    const discard = page.getByRole('button', { name: /^Discard/ })
    if (await until(async () => (await discard.count()) > 0, 2_000)) await discard.click()
    check(where, 'with no reload', loads.count === from, `${loads.count - from} loads`)
    check(
      where,
      'and the copy is kept',
      (await savedKeys(page)).join() === `ledger:${account}`,
      (await savedKeys(page)).join(', '),
    )

    const mark = site.state.requests.length
    await page.getByRole('button', { name: 'Transactions' }).click()
    check(
      where,
      'and the Transactions list is still read from the server',
      (await until(() => says(page, rowOf(ANA)), 5_000)) &&
        site.state.requests.slice(mark).some(({ path }) => path === '/api/expenses/transactions/list'),
      site.state.requests
        .slice(mark)
        .map(({ path }) => path)
        .join(', '),
    )

    await page.reload()
    check(
      where,
      'a launch says why from the start, on live data, with + there to ask for a subscription',
      (await until(() => says(page, READ_ONLY), 10_000)) &&
        (await canAdd(page)) &&
        !(await says(page, 'Showing saved data')),
      await page.locator('body').innerText(),
    )

    signIn.setFree(true)
    await refresh()
    check(
      where,
      'once the account may write, a refresh brings editing back',
      (await until(() => canAdd(page), 10_000)) && (await until(async () => !(await says(page, READ_ONLY)), 5_000)),
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** The first words of the two lines for a computer that went unused for 7 days (`src/ui/access/signInWords.ts`). */
const COPY_HIDDEN = 'so the copy saved here is hidden.'
const UNUSED = 'for 7 days, so you were signed out.'

/** A phone as each engine plays one, which the page has to take for a phone, and a window on a computer as narrow as one. */
const phoneOf = (engine) => {
  const { userAgent, viewport, hasTouch, isMobile } = devices[engine === 'webkit' ? 'iPhone 15' : 'Pixel 7']
  return { userAgent, viewport, hasTouch, isMobile }
}
const NARROW = { viewport: { width: 375, height: 812 } }

/**
 * Someone signs in through the provider on `device`, and the app keeps their copy. `pass` lets time go by for the
 * browser's clock and for the server's sessions alike, with nobody there. With `timers` the page's own run too, for a
 * test that moves the clock itself (`clock.fastForward`).
 */
async function signedInOn(
  browser,
  own,
  device,
  timers = false,
) {
  const context = await browser.newContext(device)
  if (timers) await context.clock.install()
  await context.addInitScript((row) => {
    window.rowSeen = false
    const look = () => (window.rowSeen ||= document.body?.innerText.includes(row) ?? false)
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true })
  }, rowOf(ANA))
  const page = await context.newPage()
  await page.goto(`${own.site.origin}/`)
  // Before the trip: a worker that becomes active while the page comes back may never take that page.
  await controlled(page)
  await page.locator('[data-provider="google"][aria-disabled="false"]').waitFor({ timeout: 10_000 })
  await signInWithGoogle(own, page, ANA)
  await until(() => says(page, rowOf(ANA)), 10_000)
  await until(async () => (await savedKeys(page)).length === 1, 5_000)
  let ahead = 0
  return {
    context,
    page,
    async pass(
      ms,
      server = true,
    ) {
      ahead += ms
      await context.clock.setSystemTime(Date.now() + ahead)
      if (server) own.signIn.letPass(ms)
    },
  }
}

const surfaceOf = ({ signIn }) =>
  signIn.db.prepare('SELECT surface FROM sessions ORDER BY created_at DESC LIMIT 1').get()?.surface
const lastUsed = (page) => page.evaluate(() => localStorage.getItem('keel:last-used'))

/**
 * A computer that nobody opens Keel on for 7 days: the session is over and the copy goes. On each side of the limit, and
 * with a network, without one, and with a clock that was only moved.
 */
async function ownSignInUnusedDays(
  browser,
  engine,
) {
  for (const [label, ms, unused] of [
    ['just under 7 days', 7 * DAY_MS - HOUR_MS, false],
    ['just over 7 days', 7 * DAY_MS + HOUR_MS + 60_000, true],
  ]) {
    const where = `${engine}, a computer unused for ${label}`
    const own = await startOwnSignIn()
    const { site } = own
    const { context, page, pass } = await signedInOn(browser, own, NARROW)
    const body = () => page.locator('body').innerText()
    try {
      check(where, 'a narrow window is still a computer', surfaceOf(own) === 'computer', surfaceOf(own))
      await page.goto('about:blank')
      await pass(ms)
      await goOffline(site, context, engine)
      await visit(page, site.origin, '/')
      check(
        where,
        unused ? 'with no network, the copy is hidden and the page says so' : 'with no network, the copy opens',
        await until(() => says(page, unused ? COPY_HIDDEN : rowOf(ANA)), 10_000),
        await body(),
      )
      if (unused) {
        check(where, 'her row was never on the page', !(await page.evaluate(() => window.rowSeen)))
        check(where, 'and nothing is removed while only the clock says so', (await savedKeys(page)).length === 1)
        const buttons = page.locator('[data-provider]')
        check(
          where,
          'with both ways to sign in there',
          (await buttons.count()) === 2,
          `${await buttons.count()}; ${await body()}`,
        )
      }
      await page.goto('about:blank')
      await comeBack(site, context, engine)
      await page.goto(`${site.origin}/`)
      if (unused) {
        check(
          where,
          'with a network, it says that she was signed out',
          await until(() => says(page, UNUSED), 10_000),
          await body(),
        )
        check(
          where,
          'the copy is gone from the browser',
          await until(async () => (await savedKeys(page)).length === 0, 5_000),
          (await savedKeys(page)).join(),
        )
        check(where, 'and her row was never on the page', !(await page.evaluate(() => window.rowSeen)))
        await page.reload()
        check(where, 'loaded again, it says the same', await until(() => says(page, UNUSED), 10_000), await body())
        await page.locator('[data-provider="google"][aria-disabled="false"]').waitFor({ timeout: 10_000 })
        await signInWithGoogle(own, page, ANA)
        check(where, 'signing in again opens the app', await until(() => canAdd(page), 15_000), await body())
        check(
          where,
          'and keeps a copy anew',
          await until(async () => (await savedKeys(page)).length === 1, 5_000),
          (await savedKeys(page)).join(),
        )
      } else {
        check(where, 'with a network, the app is live', await until(() => canAdd(page), 10_000), await body())
      }
    } finally {
      await context.close()
      await own.close()
    }
  }

  const where = `${engine}, a computer whose clock is moved`
  const own = await startOwnSignIn()
  const { site } = own
  const { context, page, pass } = await signedInOn(browser, own, {})
  try {
    await page.goto('about:blank')
    await pass(30 * DAY_MS, false)
    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    check(where, 'ahead a month, hides the copy', await until(() => says(page, COPY_HIDDEN), 10_000))
    await page.goto('about:blank')
    await comeBack(site, context, engine)
    await page.goto(`${site.origin}/`)
    check(
      where,
      'and it opens again once the server says that the session is live',
      (await until(() => canAdd(page), 10_000)) && (await savedKeys(page)).length === 1,
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/** A picture of one pixel, which the server takes for a receipt and a page can show. */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** Writes a ledger of one row and one receipt with the app's own routes, as the person signed in on `page`. Returns the receipt's path. */
const writeLedger = (
  page,
  description,
) =>
  page.evaluate(
    async ([description, pixel]) => {
      const post = async (
        path,
        body,
      ) => {
        const sent =
          body instanceof FormData
            ? { body }
            : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
        const response = await fetch(`/api/expenses/${path}`, { method: 'POST', ...sent })
        if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
        return (await response.json()).id
      }
      const named = { name: 'Everyday', active: true }
      const accountId = await post('accounts', { ...named, kind: 'debit', settlement: 'immediate' })
      const categoryId = await post('categories', { ...named, monthlyBudgetCents: 30_000, sortOrder: 0 })
      const today = new Date()
      const budgetMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
      const row = { accountId, categoryId, budgetMonth, date: `${budgetMonth}-01`, type: 'expense', amountCents: 450 }
      const transactionId = await post('transactions', { ...row, description, cancelled: false })
      const form = new FormData()
      form.set('transactionId', String(transactionId))
      const bytes = Uint8Array.from(atob(pixel), (char) => char.charCodeAt(0))
      form.set('file', new Blob([bytes], { type: 'image/png' }), 'receipt.png')
      return `/api/expenses/attachments/${await post('attachments', form)}`
    },
    [description, PIXEL],
  )

/** Loads `path` as a picture on the page, and says whether it came. */
const showsPicture = (
  page,
  path,
) =>
  page.evaluate(
    (src) =>
      new Promise((resolve) => {
        const picture = new Image()
        picture.onload = () => resolve(true)
        picture.onerror = () => resolve(false)
        picture.src = src
      }),
    path,
  )

/** What the browser's own cache answers for each of `paths`, as a line in the developer tools would read it. */
const readFromCache = (
  page,
  paths,
) =>
  page.evaluate(async (wanted) => {
    const found = await Promise.all(
      wanted.map((path) =>
        fetch(path, { cache: 'only-if-cached', mode: 'same-origin' }).then(
          (response) => (response.ok ? path : null),
          () => null,
        ),
      ),
    )
    return found.filter((path) => path !== null)
  }, paths)

/**
 * Ana signs in on `device` and uses her ledger, with the real routes behind it, so every answer has the server's own
 * headers. `paths` is everything of hers the page read.
 */
async function anaWithHerLedger(
  browser,
  device,
) {
  const own = await startOwnSignIn({ ledger: true })
  const context = await browser.newContext(device)
  const page = await context.newPage()
  const paths = new Set()
  page.on('request', (request) => {
    const { origin, pathname, search } = new URL(request.url())
    if (origin === own.site.origin && pathname.startsWith('/api/expenses') && request.method() === 'GET')
      paths.add(pathname + search)
  })
  await page.goto(`${own.site.origin}/`)
  // Before the trip, as in `signedInOn`.
  await controlled(page)
  await page.locator('[data-provider="google"][aria-disabled="false"]').waitFor({ timeout: 10_000 })
  await signInWithGoogle(own, page, ANA)
  await until(() => canAdd(page), 10_000)
  const receipt = await writeLedger(page, rowOf(ANA))
  await page.goto(`${own.site.origin}/`)
  await until(() => says(page, rowOf(ANA)), 10_000)
  await until(async () => (await savedKeys(page)).length === 1, 5_000)
  // The parts the first screen does not ask for, each twice, since a browser may keep only what is asked for again.
  const more = ['series', 'usage', 'attachments'].map((part) => `/api/expenses/${part}`)
  for (let i = 0; i < 2; i += 1)
    await page.evaluate(
      (asked) => Promise.all(asked.map((path) => fetch(path).then((response) => response.arrayBuffer()))),
      [...more, ...paths],
    )
  const shown = await showsPicture(page, receipt)
  return { own, context, page, paths: [...paths], receipt, shown }
}

/**
 * What the browser itself keeps of the server's answers, which the app cannot remove. On a computer it is nothing: not
 * after signing out, here or everywhere, not after deleting the account, not after 7 days, with or without a network,
 * and not once someone else has signed in.
 */
async function ownSignInBrowserCache(
  browser,
  engine,
) {
  // Playwright's WebKit keeps no answer of any site, so only Chromium can be asked what it has. That the server tells
  // every browser to keep nothing is in `functions/api/browserKeeps.integration.test.ts`.
  if (engine !== 'chromium') return
  const nothingLeft = async (
    where,
    { page, paths, receipt },
  ) => {
    const left = await readFromCache(page, paths)
    check(where, 'with no network, the browser has nothing of hers to read', left.length === 0, left.join(', '))
    check(where, 'and her receipt is not shown', !(await showsPicture(page, receipt)))
  }

  const phone = await anaWithHerLedger(browser, phoneOf(engine))
  try {
    const where = `${engine}, the browser's own cache on a phone`
    const kept = await readFromCache(phone.page, phone.paths)
    const parts = ['reference', 'transactions/months', 'cube', 'series', 'usage', 'attachments']
    const expected = [...parts.map((part) => `/api/expenses/${part}`), phone.receipt]
    const missing = expected.filter((path) => !kept.some((found) => found.split('?')[0] === path))
    check(where, 'her ledger and her receipt are kept, so the read finds what is there', missing.length === 0, missing)
  } finally {
    await phone.context.close()
    await phone.own.close()
  }

  const endings = {
    'signing out': async ({ page }) => {
      await toAccount(page)
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      return until(() => says(page, 'You’re signed out.'), 10_000)
    },
    'signing out everywhere': async ({ page }) => {
      await toAccount(page)
      await page.getByRole('button', { name: 'Sign out everywhere' }).click()
      const question = page.getByRole('alertdialog', { name: 'Sign out everywhere?' })
      await question.getByRole('button', { name: 'Sign out everywhere' }).click()
      return until(() => says(page, 'You were signed out on all your devices.'), 10_000)
    },
    'deleting the account': async ({ page }) => {
      await toAccount(page)
      await page.getByRole('button', { name: 'Delete account', exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Continue with Google' }).click()
      await page.locator('#agree').click()
      await page.getByRole('heading', { name: 'Delete your account now?' }).waitFor({ timeout: 15_000 })
      await openingGone(page)
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete account' }).click()
      return until(() => says(page, 'Your account is deleted'), 15_000)
    },
    '7 days unused': async (ana) => {
      const { own, context, page } = ana
      await page.goto('about:blank')
      await context.clock.setSystemTime(Date.now() + 7 * DAY_MS + HOUR_MS + 60_000)
      own.signIn.letPass(7 * DAY_MS + HOUR_MS + 60_000)
      await goOffline(own.site, context, engine)
      await visit(page, own.site.origin, '/')
      const hidden = await until(() => says(page, COPY_HIDDEN), 10_000)
      await nothingLeft(`${engine}, the browser's own cache after 7 days unused, before any answer`, ana)
      await page.goto('about:blank')
      await comeBack(own.site, context, engine)
      await page.goto(`${own.site.origin}/`)
      return hidden && (await until(() => says(page, UNUSED), 10_000))
    },
    'someone else signing in': async ({ own, page }) => {
      own.signIn.loseSessions()
      await page.goto(`${own.site.origin}/`)
      await openSheet(page)
      await signInWithGoogle(own, page, BEN)
      return until(async () => (await canAdd(page)) && !(await says(page, rowOf(ANA))), 15_000)
    },
  }
  for (const [ending, end] of Object.entries(endings)) {
    const where = `${engine}, the browser's own cache after ${ending}`
    const ana = await anaWithHerLedger(browser, NARROW)
    try {
      check(where, 'her receipt was shown before', ana.shown && ana.paths.includes(ana.receipt), ana.paths.join(', '))
      check(where, 'the session has ended', await end(ana), await ana.page.locator('body').innerText())
      await goOffline(ana.own.site, ana.context, engine)
      await nothingLeft(where, ana)
    } finally {
      await ana.context.close()
      await ana.own.close()
    }
  }
}

/** Two tabs left open on a computer for over 7 days, one with a form: the first touch of either takes the app away. */
async function ownSignInLeftOpen(
  browser,
  engine,
) {
  const where = `${engine}, two tabs left open on a computer`
  const own = await startOwnSignIn()
  const { context, page, pass } = await signedInOn(browser, own, {})
  try {
    const form = await context.newPage()
    await form.goto(`${own.site.origin}/`)
    await until(() => canAdd(form), 10_000)
    await openingGone(form)
    await form.getByRole('button', { name: 'Add transaction' }).first().click()
    const amount = form.locator('input[inputmode="decimal"]:visible').first()
    await amount.fill('12')

    // Only the clock moves: the server is asked, and what is typed stays.
    await pass(30 * DAY_MS, false)
    const asked = () => own.site.state.requests.filter(({ path }) => path === '/api/access/status').length
    const before = asked()
    const noted = await lastUsed(form)
    await amount.press('End')
    check(
      where,
      'a clock that is moved has the server asked, and the form stays as it was',
      (await until(async () => asked() > before && (await lastUsed(form)) !== noted, 10_000)) &&
        (await amount.inputValue()) === '12',
      await lastUsed(form),
    )

    await pass(7 * DAY_MS + HOUR_MS + 60_000)
    await page.mouse.click(5, 5)
    check(
      where,
      'after 7 days the one that is touched closes and says why',
      (await until(() => says(page, UNUSED), 10_000)) && !(await says(page, rowOf(ANA))),
      await page.locator('body').innerText(),
    )
    await form.mouse.click(5, 5)
    check(
      where,
      'and so does the one with a form nobody has typed in since',
      (await until(() => says(form, UNUSED), 10_000)) && (await form.getByRole('dialog').count()) === 0,
      await form.locator('body').innerText(),
    )
    check(
      where,
      'and the copy is gone',
      await until(async () => (await savedKeys(page)).length === 0, 5_000),
      (await savedKeys(page)).join(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/**
 * A tab left open on a computer for a week, with the page's own timers running and the real session code behind it. What
 * it asks for by itself must not start the 7 days again: the payments to review at each midnight and after a push, and
 * its own look at whether the session is over, which comes a little early here.
 */
async function ownSignInNobodyThere(
  browser,
  engine,
) {
  const where = `${engine}, a tab left open on a computer with nobody there`
  const own = await startOwnSignIn()
  const { context, page } = await signedInOn(browser, own, {}, true)
  const requested = (path) => own.site.state.requests.filter((request) => request.path === path).length
  const limit = () => own.signIn.db.prepare('SELECT idle_expires_at FROM sessions').get()?.idle_expires_at
  const left = () => Math.round((Date.parse(limit()) - Date.now()) / HOUR_MS)
  const shown = async () => (await canAdd(page)) && (await says(page, rowOf(ANA)))
  /** Does something to the page, and waits until the server has answered what the page asks for because of it. */
  const asksFor = async (
    path,
    does,
  ) => {
    const answered = page.waitForResponse((response) => new URL(response.url()).pathname === path, { timeout: 10_000 })
    await does()
    return answered.then(
      () => true,
      () => false,
    )
  }
  const LIST = '/api/recommendations'
  const STATUS = '/api/access/status'
  try {
    const noted = await lastUsed(page)
    const status = requested(STATUS)
    let midnights = 0
    for (let day = 1; day <= 7; day++) {
      own.signIn.letPass(DAY_MS)
      if (await asksFor(LIST, () => page.clock.fastForward(DAY_MS))) midnights += 1
    }
    check(where, 'it reads the payments to review at every midnight', midnights === 7, `${midnights}`)
    check(where, 'which leaves the session an hour of its 7 days', left() === 1, `${left()} h`)
    const push = () =>
      page.evaluate(() =>
        navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'review-changed' } })),
      )
    check(where, 'it reads them again when a payment is announced', await asksFor(LIST, push))
    check(where, 'which leaves it the same', left() === 1, `${left()} h`)
    check(
      where,
      'all that while it stays open and asks for nothing else of the person',
      (await shown()) && requested(STATUS) === status && (await lastUsed(page)) === noted,
      `${requested(STATUS) - status}`,
    )

    const before = limit()
    check(
      where,
      'an hour later it asks whether the session is over',
      await asksFor(STATUS, () => page.clock.fastForward(HOUR_MS + 60_000)),
    )
    check(
      where,
      'and a session the server still holds live is not started again by that',
      limit() === before && (await lastUsed(page)) === noted && (await shown()),
      `${before} ${limit()}`,
    )
    own.signIn.letPass(HOUR_MS)
    await page.clock.fastForward(11 * 60_000)
    check(
      where,
      'once the server ends it the app goes by itself and says why',
      (await until(() => says(page, UNUSED), 10_000)) && !(await says(page, rowOf(ANA))),
      await page.locator('body').innerText(),
    )
    check(
      where,
      'and the copy is gone',
      await until(async () => (await savedKeys(page)).length === 0, 5_000),
      (await savedKeys(page)).join(),
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/** A phone, and today's address: no days are counted, nothing is written down for them, and the copy opens as it did. */
async function noDaysCounted(
  browser,
  engine,
) {
  {
    const where = `${engine}, a phone unused for 59 days`
    const own = await startOwnSignIn()
    const { context, page, pass } = await signedInOn(browser, own, phoneOf(engine))
    try {
      check(where, 'is a phone to the server', surfaceOf(own) === 'web', surfaceOf(own))
      check(where, 'no days are counted on it', (await lastUsed(page)) === null, await lastUsed(page))
      await page.goto('about:blank')
      await pass(59 * DAY_MS)
      await goOffline(own.site, context, engine)
      await visit(page, own.site.origin, '/')
      check(where, 'with no network, the copy opens', await until(() => says(page, rowOf(ANA)), 10_000))
      await page.goto('about:blank')
      await comeBack(own.site, context, engine)
      await page.goto(`${own.site.origin}/`)
      check(where, 'with one, the app is live', await until(() => canAdd(page), 10_000))
    } finally {
      await context.close()
      await own.close()
    }
  }
  const where = `${engine}, today's address after a year`
  const site = await startSite({ root: DIST })
  serveApi(site)
  const context = await browser.newContext()
  await context.addInitScript(() => {
    window.touched = []
    for (const method of ['getItem', 'setItem', 'removeItem']) {
      const real = Storage.prototype[method]
      Storage.prototype[method] = function (
        key,
        ...rest
      ) {
        window.touched.push(key)
        return real.call(this, key, ...rest)
      }
    }
  })
  const page = await context.newPage()
  const untouched = async () => {
    const keys = await page.evaluate(() => window.touched)
    return keys.length > 0 && !keys.includes('keel:last-used') && !keys.includes('keel:nobody-here')
  }
  try {
    await page.goto(`${site.origin}/`)
    await controlled(page)
    await until(() => canAdd(page), 10_000)
    await until(async () => (await savedKeys(page)).includes(`ledger:${OWNER}`), 5_000)
    check(where, 'the note of the last use is neither read nor written', await untouched())
    const record = await page.evaluate(
      (key) =>
        new Promise((resolve) => {
          const open = indexedDB.open('expense-tracker-offline', 1)
          open.onsuccess = () => {
            const get = open.result.transaction('snapshots').objectStore('snapshots').get(key)
            get.onsuccess = () => resolve(Object.keys(get.result).sort().join())
          }
        }),
      `ledger:${OWNER}`,
    )
    check(
      where,
      'and the copy has nothing new in it',
      record === 'format,key,ledger,owner,savedAt,version,viewed',
      record,
    )
    // Left open, and then opened with no network.
    await context.clock.setSystemTime(Date.now() + 365 * DAY_MS)
    const asked = page
      .waitForRequest((request) => request.url().includes('/api/access/status'), { timeout: 2_000 })
      .then(
        () => true,
        () => false,
      )
    await page.keyboard.press('Shift')
    check(
      where,
      'an app left open stays, and asks nothing',
      !(await asked) && (await canAdd(page)) && (await untouched()),
    )
    await page.goto('about:blank')
    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    check(
      where,
      'with no network, the copy opens and stays',
      (await until(() => says(page, NEWEST_DESCRIPTION), 10_000)) &&
        (await savedKeys(page)).join() === `ledger:${OWNER}` &&
        (await untouched()),
      await page.locator('body').innerText(),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/**
 * What an earlier build of the app saved on the device, with that build's own worker, opens with this one: with no
 * network, with one that says nothing, and with one that works, where the app is as editable as it was. Every request
 * for the ledger is held until the last step, so that the copy on the screen is the one the earlier build wrote.
 */
async function copyOfEarlierBuild(
  browser,
  engine,
) {
  const where = `${engine}, what an earlier build saved`
  if (EARLIER_DIST === null) return console.log(`  skip ${where}: EARLIER_DIST names no build`)
  const site = await startSite({ root: EARLIER_DIST })
  serveApi(site)
  const { context, page } = await visited(browser, site)
  const loads = countLoads(page)
  const script = () => page.evaluate(() => document.querySelector('script[src]')?.getAttribute('src'))
  const kept = async () => (await savedKeys(page)).join() === `ledger:${OWNER}`
  const savedAt = () =>
    page.evaluate(
      (key) =>
        new Promise((resolve) => {
          const open = indexedDB.open('expense-tracker-offline', 1)
          open.onsuccess = () => {
            const get = open.result.transaction('snapshots').objectStore('snapshots').get(key)
            get.onsuccess = () => resolve(get.result?.savedAt)
          }
        }),
      `ledger:${OWNER}`,
    )
  const readOnlyCopy = async () =>
    (await until(() => says(page, NEWEST_DESCRIPTION), ACCESS_ANSWER_MS + SLACK_MS)) && !(await canAdd(page))
  try {
    await keepSettings(page, OWNER)
    const [earlier, written] = [await script(), await savedAt()]

    const release = site.hold('/api/expenses/reference')
    const releaseStatus = site.hold('/api/access/status')
    site.state.root = DIST
    const from = loads.count
    await page.goto(`${site.origin}/`)
    check(
      where,
      'this build is what the network answers with, under the earlier worker',
      (await script()) !== earlier,
      await script(),
    )
    check(
      where,
      'with a server that says nothing, the copy opens',
      await readOnlyCopy(),
      await page.locator('body').innerText(),
    )
    await checkForUpdate(page)
    await until(() => loads.count >= from + 2)
    await controlled(page)
    releaseStatus()
    check(
      where,
      'once the server names the person, the copy stays on the screen',
      await readOnlyCopy(),
      await page.locator('body').innerText(),
    )

    await goOffline(site, context, engine)
    await visit(page, site.origin, '/')
    check(
      where,
      'with no network, this build opens on the copy',
      (await readOnlyCopy()) && (await script()) !== earlier,
      await page.locator('body').innerText(),
    )
    check(
      where,
      'which is still the one the earlier build wrote',
      (await kept()) && (await savedAt()) === written,
      `${await savedAt()}`,
    )

    release()
    await comeBack(site, context, engine)
    await page.goto(`${site.origin}/`)
    check(
      where,
      'with a network, the app is live and editable, and nothing says it is read-only',
      (await until(() => canAdd(page), 15_000)) && !(await says(page, READ_ONLY)),
      await page.locator('body').innerText(),
    )
    check(
      where,
      'and the menu of the other apps is there',
      (await page.getByRole('button', { name: /navigat/i }).count()) > 0,
    )
    await page.getByRole('button', { name: 'Settings' }).first().click()
    check(
      where,
      'and the settings the earlier build saved are read',
      await until(() => says(page, 'Gym they stopped'), 10_000),
      await page.locator('body').innerText(),
    )
    check(
      where,
      'and the browser holds nothing it did not hold before',
      (await kept()) && (await page.evaluate(() => localStorage.getItem('keel:account'))) === null,
      `${await savedKeys(page)}; ${await page.evaluate(() => Object.keys(localStorage))}`,
    )

    // An earlier build put back is the other way round: it opens what this one saved.
    await until(async () => (await savedAt()) !== written, 10_000)
    site.state.root = EARLIER_DIST
    const back = site.hold('/api/access/status')
    await page.goto(`${site.origin}/`)
    check(
      where,
      'and the earlier build, put back, opens what this one saved',
      (await readOnlyCopy()) && (await script()) === earlier,
      await page.locator('body').innerText(),
    )
    back()
  } finally {
    await context.close()
    await site.close()
  }
}

if (!existsSync(join(DIST, 'sw.js'))) {
  console.error(`${join(DIST, 'sw.js')} does not exist: run \`npm run build\` first`)
  process.exit(1)
}

const SCENARIOS = [
  firstVisitThenNoNetwork,
  savedCopyWithNoNetwork,
  olderCopyWithNoNetwork,
  silentNetworkWithCopy,
  silentNetworkWithoutCopy,
  slowLedgerWithCopy,
  tryAgainWaits,
  readerKeepsPlace,
  decisionsHeldAsThePageGoes,
  someoneElsesCopy,
  refusedOrFailing,
  signInEndedNarrowLargeText,
  updateFromDeployed,
  updateBeforeRegistration,
  updateThatCannotInstall,
  newVersionOnReturn,
  newVersionOverWork,
  newVersionInTwoTabs,
  newVersionOverDecisions,
  behindAccess,
  leftWhileScriptsLoad,
  sessionEndedOverCopy,
  signInEndedOnReturn,
  ownSignInRanOut,
  ownSignInEnded,
  ownSignInScreen,
  ownSignInAsTheWorkerStarts,
  startsWithoutItsWorker,
  ownSignInInTheIPhoneApp,
  ownSignInOneAfterAnother,
  ownSignInMarkAndBox,
  ownSignInButtonsHoldStill,
  ownSignInButtonsHoldStillScrolled,
  ownSignInSheetButtonsHoldStill,
  ownSignInScreenNarrow,
  ownSignInOverSomeonesCopy,
  ownSignInTwoTabsAtOnce,
  ownSignInAgainInAnotherTab,
  ownSignInCutOff,
  ownSignInAgainCancelled,
  ownSignInSignOut,
  ownSignInLeftUnheard,
  ownSignInLeftSecondWindow,
  ownSignInLeftStorageFull,
  ownSignInLeftCutOff,
  ownSignInLeftKilled,
  ownSignInAgainNarrow,
  ownSignInTwoPeople,
  ownSignInLateAnswer,
  ownSignInReadOnly,
  ownSignInUnusedDays,
  ownSignInBrowserCache,
  ownSignInLeftOpen,
  ownSignInNobodyThere,
  noDaysCounted,
  copyOfEarlierBuild,
]

const tmp = mkdtempSync(join(tmpdir(), 'offline-start-'))
try {
  for (const engine of ENGINES) {
    console.log(engine)
    const browser = await LAUNCH[engine].launch()
    try {
      for (const scenario of SCENARIOS) {
        if (ONLY.length > 0 && !ONLY.some((part) => scenario.name.toLowerCase().includes(part))) continue
        await scenario(browser, engine, tmp)
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log('\nevery check passed')
