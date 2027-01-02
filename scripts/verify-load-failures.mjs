#!/usr/bin/env node
/**
 * Playwright check that nobody is left on a blank page, or on a screen with nothing to press, when one of the app's files
 * does not load. Chromium and WebKit, against the production build in `dist` (run `npm run build` first), served the way
 * Cloudflare Pages serves it (`offlineStart/site.mjs`).
 *
 * Every script and stylesheet of the build is made to fail in turn, and every screen is opened. The unit tests cannot stand
 * in for this: how a failed file behaves is the browser's and the bundler's doing, and a mocked import does neither.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), ONLY=<parts of scenario function names,
 * comma-separated>. Exits 1 and says what was on the screen if anything fails.
 */
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { startSignIn } from './offlineStart/signIn.mjs'
import { startSite } from './offlineStart/site.mjs'
import { stayLocal } from './stayLocal.mjs'
import { SETS } from './verifyReviewCardData.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = process.env.DIST ?? join(ROOT, 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
/** Parts of file names, comma-separated, to try those files alone in `everyFile`. */
const FILES = (process.env.FILES ?? '').split(',').filter(Boolean)
const ONLY = (process.env.ONLY ?? '').toLowerCase().split(',').filter(Boolean)
/** How many files are tried side by side: no more than the machine has cores, or a page waits for its turn and not the app. */
const AT_ONCE = Math.min(6, availableParallelism())
/** For a click to be taken. Long, since it only tells a slow machine from a page that is stuck. */
const CLICK_MS = 20_000
/** For what a page is to show. Under the 15 seconds after which the app speaks of a slow part, or that would pass for an answer. */
const SHOWN_MS = 13_000

const UNREACHABLE = 'Can’t reach Keel. Check your connection and try again.'
const MESSAGES = [
  UNREACHABLE,
  "Couldn't load this screen",
  "Couldn't load the form",
  'The guide could not be loaded.',
  'This card could not be shown.',
  'The chart did not load.',
]
const ANA = { sub: 'stand-in-ana', email: 'ana@example.com' }
const BEN = { sub: 'stand-in-ben', email: 'ben@example.com' }

const failures = []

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
  ms = SHOWN_MS,
) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await condition().catch(() => false)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/**
 * What the page shows, for a failure to say. The start's message is in a shadow root, which the page's text leaves out,
 * and the tab marked as current tells a press that did nothing from a screen that did not come.
 */
const onScreen = (page) =>
  page
    .evaluate(() => {
      const text = document.body.innerText.replace(/\s*\n\s*/g, ' / ').slice(0, 300) || 'NOTHING'
      const message = document.getElementById('start-message')?.shadowRoot?.textContent
      const tab = document.querySelector('[aria-current="page"]')?.textContent
      return `${message ? `[start message: ${message}] ` : ''}${tab ? `[current tab: ${tab}] ` : ''}${text}`
    })
    .catch((error) => String(error).split('\n')[0])

/** Waits until `site` has been asked for nothing for a second: what a page fetches as it opens can come late. */
async function quiet(site) {
  let asked = site.state.requests.length
  let since = Date.now()
  return until(() => {
    const now = site.state.requests.length
    if (now !== asked) [asked, since] = [now, Date.now()]
    return Promise.resolve(Date.now() - since >= 1_000)
  })
}

const built = readdirSync(join(DIST, 'assets')).filter((name) => /\.(js|css)$/.test(name))
const fileOf = (name) => {
  const found = built.filter((file) => file.startsWith(`${name}-`) && file.endsWith('.js'))
  if (found.length !== 1) throw new Error(`The build has ${found.length} files for ${name}`)
  return `/assets/${found[0]}`
}

/** The build's id, by which a tab knows that its one reload is used. The script in the page itself ends with it. */
const BUILD = (() => {
  const page = readFileSync(join(DIST, 'index.html'), 'utf8')
  const id = /\([`'"]([\w-]+)[`'"]\)\}\)\(\);?<\/script>/.exec(page)?.[1]
  if (!id) throw new Error('index.html does not say which build it is (see vite.startGuard.ts)')
  return id
})()

/** A button that goes with a message and can be pressed now. */
const retryButton = (page) =>
  page.locator('button:not([aria-disabled=true])').filter({ hasText: /^(Try again|Reload)$/ })

async function told(page) {
  for (const message of MESSAGES) {
    const said = page.getByText(message).first()
    if (!(await said.isVisible())) continue
    // The button of the same message: the one nearest up the page that holds both.
    const near = page.locator(':is(dialog, [role=dialog], [role=alert], section, main, body, #start-message)')
    if (
      (await near
        .filter({ has: said })
        .filter({ has: retryButton(page) })
        .count()) > 0
    )
      return message
    if ((await startMessage(page).count()) > 0 && (await retryButton(page).count()) > 0) return message
  }
  return null
}

/** A page whose one automatic reload is spent, unless `reloads`. Without a service worker: a first visit, the worst case. */
async function newPage(
  browser,
  { reloads = false, worker = false, storageState = undefined, bypassCSP = false, width = 1280 } = {},
) {
  const context = await browser.newContext({
    serviceWorkers: worker ? 'allow' : 'block',
    viewport: { width, height: 900 },
    storageState,
    bypassCSP,
  })
  // It opens Settings, Capture, whose links lead to an app on this computer.
  await stayLocal(context)
  if (!reloads) await context.addInitScript((build) => sessionStorage.setItem('chunk-reload-build', build), BUILD)
  const page = await context.newPage()
  page.setDefaultTimeout(CLICK_MS)
  const loads = { count: 0 }
  page.on('domcontentloaded', () => (loads.count += 1))
  return { context, page, loads }
}

async function newSite(dataset = demoDataset(new Date())) {
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, dataset)
  const recommendations = SETS.three()
  site.state.api.set('/api/recommendations', { recommendations, next: null, openCount: recommendations.length })
  return site
}

const nav = (
  page,
  name,
) =>
  page
    .getByRole('button')
    // The Dashboard's button starts with how many payments wait.
    .filter({ hasText: new RegExp(`^\\d*${name}$`) })
    .first()
    .click()
/** The open form's own box: the page also holds that of "Add multiple", hidden, which has the same name and comes first. */
const description = (page) => page.getByRole('dialog').getByLabel('Description').filter({ visible: true }).first()
const pressAdd = (page) => page.getByRole('button', { name: 'Add transaction', exact: true }).first().click()

/** Every place that loads code of its own: how to get there from the open app, what shows it is there, and how to leave. */
const STOPS = [
  { name: 'Dashboard', open: async () => {}, there: (page) => page.getByText('Recent activity') },
  {
    name: 'To review',
    open: async () => {},
    there: (page) => page.getByRole('heading', { name: /to review/ }),
  },
  {
    name: 'a captured payment’s form',
    open: async (page) => {
      // The card opens folded.
      const row = page.getByRole('button', { name: /^Review / }).first()
      if (!(await row.isVisible()))
        await page
          .getByRole('button', { expanded: false })
          .filter({ hasText: /to review/ })
          .click()
      await row.click()
    },
    there: (page) =>
      page
        .getByRole('dialog')
        .getByText(/From your bank/i)
        .first(),
    close: true,
    needs: 'To review',
  },
  {
    name: 'the add form',
    open: pressAdd,
    there: description,
    close: true,
  },
  { name: 'Transactions', there: (page) => page.getByRole('button', { name: 'Filters' }) },
  { name: 'Analytics', there: (page) => page.getByRole('tab', { name: 'Overview' }) },
  {
    name: 'Goals',
    there: (page) => page.getByText('Invested portfolio projection').first(),
  },
  {
    name: 'the spread card',
    open: (page) => page.getByRole('heading', { name: 'How far luck could move the plan' }).scrollIntoViewIfNeeded(),
    there: (page) => page.getByText(/The plan replayed in/),
    needs: 'Goals',
  },
  { name: 'Settings', there: (page) => page.getByRole('tab', { name: 'Preferences' }) },
  {
    name: 'Settings, Capture',
    open: (page) => page.getByRole('tab', { name: 'Capture', exact: true }).click(),
    there: (page) => page.getByRole('heading', { name: 'Set up capture' }),
    needs: 'Settings',
  },
  {
    name: 'the guide',
    open: async (page) => {
      await page.getByRole('tab', { name: 'Setup', exact: true }).click()
      await page.getByRole('button', { name: 'Open the guide' }).click()
    },
    there: (page) => page.getByRole('dialog', { name: 'Getting started guide' }).getByRole('heading').nth(1),
    close: true,
    needs: 'Settings',
  },
]
const stopNamed = (name) => STOPS.find((stop) => stop.name === name)

const openStop = (
  page,
  stop,
) => (stop.open ? stop.open(page) : nav(page, stop.name))

async function reach(
  page,
  stop,
) {
  if (stop.needs) await reach(page, stopNamed(stop.needs))
  await openStop(page, stop)
  return until(() => stop.there(page).isVisible())
}

/** `there`, the message shown in its place, or null for neither. */
async function outcome(
  page,
  stop,
) {
  let found = null
  await until(async () => {
    const message = await told(page)
    found = message ?? ((await stop.there(page).isVisible()) ? 'there' : null)
    return found !== null
  })
  return found
}

const opened = (page) => until(() => page.getByText('Recent activity').isVisible())
/**
 * Opened, with the card that the Dashboard fetches by itself. Until that is there, a change to the server can reach the
 * card first, which then reloads the page under the next step.
 */
const settled = async (page) => (await opened(page)) && until(() => stopNamed('To review').there(page).isVisible())

/**
 * Presses the button of the message while the file still fails, then once it loads again. The server answers all along, so
 * the first press loads the page again, and a part of the Dashboard then says so once more.
 */
async function pressTheButton(
  where,
  { page, loads, site, path, stop },
) {
  const from = loads.count
  await retryButton(page).last().click()
  const reloaded = await until(() => Promise.resolve(loads.count > from))
  const onDashboard = ['Dashboard', 'To review'].includes(stop.name)
  const safe = reloaded && (onDashboard ? await until(async () => (await told(page)) !== null) : await opened(page))
  if (!safe) check(where, 'pressed while the file still fails, the app is there again', false, await onScreen(page))
  site.state.failing.delete(path)
  if (!onDashboard) {
    if (stop.needs) await reach(page, stopNamed(stop.needs))
    await openStop(page, stop)
  }
  // The page asked for it early, while it still failed, so the message can be there again: one press is then enough.
  if ((await outcome(page, stop)) !== 'there') {
    const before = loads.count
    await retryButton(page).last().click()
    await until(async () => loads.count > before || (await stop.there(page).isVisible()))
  }
  if (!(await stop.there(page).isVisible()) && !(await reach(page, stop)))
    check(where, 'pressed once the file loads again, it opens', false, await onScreen(page))
}

/** The files the page itself names: without any one of them there is no app, or one without its styles. */
const START = built.filter((file) => readFileSync(join(DIST, 'index.html'), 'utf8').includes(file))
const startMessage = (page) => page.locator('#start-message')

/** Files that no screen of the tour shows a message for, each with what happens instead. */
const QUIET = {
  'workbox-window': 'the page works without its worker, and the next visit registers it',
  recurringMarks: 'the recurring card shows without what the bank pushes say',
  savedCopy: 'read when the access check fails (`signInReturn` and the offline checks)',
  forgetPerson: 'what is kept is already marked as nobody’s, and cannot open',
  signInFlow: 'the sign-in scenarios',
  SignInScreen: 'the sign-in scenarios',
  OnboardingWizard: 'the setup scenario',
  MonthChart:
    'the scenario of the Dashboard on a phone: the tour is made at the width of a computer, which has no such chart',
  moneyOptions: 'a part of the setup box and Settings',
  browser: 'the receipts’ zip, which says so where its button is',
  ViewportDebug: 'a screen for debugging, opened by address',
  SignInPanel: 'the sign-in scenarios',
  SignInAgainSheet: 'the scenarios of signing in again',
  SessionSetting: 'the scenario of Settings, Account',
  useDeleteAccount: 'the same',
  DeleteAccountWindow: 'the same, with Delete account pressed',
  useStandsStill: 'the same, and the scenarios of signing in again',
  Notice: 'the same',
  endSession: 'the same, and that of a new ledger',
  NewLedgerScreen: 'the scenario of a new ledger',
  SubscriptionNotice:
    'the subscription’s card and line: the app is still as the server says, and they come once it loads',
  keelChannel: 'the same, and the sign-in scenarios',
  storeOps: 'the same, and the scenario of Settings, Account',
  dayWords: 'the scenarios of a new ledger and of Settings, Account',
  WhereToBuy: 'the same as the subscription’s card, and the scenario of Settings, Account',
}

async function tourWithout(
  browser,
  engine,
  file,
  how,
) {
  const where = `${engine}, without ${file} (${how})`
  const path = `/assets/${file}`
  const site = await newSite()
  site.state.failing.set(path, how)
  const { context, page, loads } = await newPage(browser)
  // The tours run side by side, so what failed is told apart by its name.
  const isFine = () => !failures.some((failure) => failure.startsWith(`${where}:`))
  try {
    await page.goto(site.origin)
    if (START.includes(file)) {
      // Waited for by name: an app without its styles is drawn before the message covers it.
      const covered = await until(async () => (await startMessage(page).count()) > 0)
      check(where, 'the start says so', covered && (await told(page)) === UNREACHABLE, await onScreen(page))
      await pressTheButton(where, { page, loads, site, path, stop: stopNamed('Dashboard') })
      const clear = await until(async () => (await startMessage(page).count()) === 0 && (await opened(page)))
      check(where, 'and the app comes once the file does', clear, await onScreen(page))
      return { file, said: ['the start'], fine: isFine() }
    }
    await outcome(page, stopNamed('Dashboard'))
    const said = []
    let first = null
    for (const stop of STOPS) {
      // What is under a screen that did not open cannot be reached, and has nothing to say.
      if (stop.needs && said.includes(stop.needs)) continue
      await openStop(page, stop).catch(() => undefined)
      const found = await outcome(page, stop)
      if (found === null) check(where, `${stop.name} opens or says why not`, false, await onScreen(page))
      if (found !== null && found !== 'there') {
        said.push(stop.name)
        first ??= stop
      }
      if (stop.close) {
        await page
          .getByRole('button', { name: 'Close' })
          .last()
          .click()
          .catch(() => undefined)
        await until(async () => (await page.getByRole('dialog').count()) === 0, 3_000)
      }
    }
    if (first) {
      await page.goto('about:blank')
      await page.goto(site.origin)
      await opened(page)
      if (first.needs) await reach(page, stopNamed(first.needs))
      await openStop(page, first)
      await until(async () => (await told(page)) !== null)
      await pressTheButton(where, { page, loads, site, path, stop: first })
    }
    return { file, said, fine: isFine() }
  } catch (error) {
    check(where, 'the tour ends', false, `${String(error).split('\n')[0]}; ${await onScreen(page)}`)
    return { file, said: [], fine: false }
  } finally {
    await context.close()
    await site.close()
  }
}

async function everyFile(
  browser,
  engine,
) {
  // A missing file answered with the app's page is what a deploy leaves behind, and what WebKit remembers across reloads.
  const jobs = built.map((file) => [file, 'page'])
  // How the others fail differs in the browser and not in the app, so a few files stand for all.
  for (const name of ['index', 'apiClient', 'TransactionsTab', 'ChartTooltip', 'GoalsTab'])
    for (const how of [503, 'cut']) jobs.push([fileOf(name).replace('/assets/', ''), how])
  if (FILES.length > 0)
    jobs.splice(0, jobs.length, ...jobs.filter(([file]) => FILES.some((part) => file.includes(part))))
  const results = []
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) results.push(await tourWithout(browser, engine, ...job))
    }),
  )
  const fine = results.filter((result) => result.fine).length
  check(engine, `${results.length} files tried, each told or not needed`, fine === results.length, `${fine} were`)
  const silent = results.filter(({ said }) => said.length === 0).map(({ file }) => file)
  const unexplained = silent.filter((file) => !Object.keys(QUIET).some((name) => file.startsWith(name)))
  check(
    engine,
    'every file that nothing was said about is one known to be quiet',
    unexplained.length === 0,
    unexplained.join(),
  )
}

/** The file fails until the page has been loaded again, as after a moment without a connection. */
async function reloadsOnce(
  browser,
  engine,
) {
  for (const [what, path, stop] of [
    ['a file of the start', fileOf('index'), stopNamed('Dashboard')],
    ['a file a screen shares', fileOf('ChartTooltip'), stopNamed('Analytics')],
  ]) {
    const where = `${engine}, ${what}`
    const site = await newSite()
    site.state.failing.set(path, 'page')
    const { context, page, loads } = await newPage(browser, { reloads: true })
    try {
      await page.goto(site.origin)
      if (stop.name !== 'Dashboard') {
        await opened(page)
        await openStop(page, stop)
      }
      await until(() => Promise.resolve(loads.count === 2))
      if (stop.name !== 'Dashboard') {
        await opened(page)
        await openStop(page, stop)
      }
      const said = await until(async () => (await told(page)) !== null)
      await page.waitForTimeout(1_500)
      check(
        where,
        'that goes on failing reloads the page once, and then says so',
        said && loads.count === 2,
        `${loads.count} loads; ${await onScreen(page)}`,
      )
    } finally {
      await context.close()
    }
    const again = await newPage(browser, { reloads: true })
    // The server tells the first page from the second. Told of the reload from here, it can have answered for the file first.
    const pages = () =>
      site.state.requests.filter((request) => request.path === '/' && request.mode === 'navigate').length
    const before = pages()
    site.state.failing.set(path, () => (pages() - before < 2 ? 'page' : undefined))
    try {
      await again.page.goto(site.origin)
      if (stop.name !== 'Dashboard') {
        await opened(again.page)
        await openStop(again.page, stop)
        await until(() => Promise.resolve(again.loads.count === 2))
      }
      const back = await opened(again.page)
      const works = back && (await reach(again.page, stop))
      check(
        where,
        'that fails once is fetched again with nothing pressed',
        works && again.loads.count === 2,
        `${again.loads.count} loads; ${await onScreen(again.page)}`,
      )
    } finally {
      await again.context.close()
      await site.close()
    }
  }
}

const MAIN_STYLES = `/assets/${START.find((file) => /^index-.*\.css$/.test(file))}`
const covered = async (page) => (await startMessage(page).count()) > 0
const styled = (page) => page.evaluate(() => getComputedStyle(document.body).margin === '0px')

/** Opens the app with its first ask for the styles failed, and returns what ends the second one, which is on its way. */
async function openWithoutStyles(
  engine,
  site,
  page,
) {
  const failFirst = site.hold(MAIN_STYLES)
  const mark = site.state.requests.length
  await page.goto(site.origin, { waitUntil: 'commit' })
  await until(() => Promise.resolve(site.state.requests.slice(mark).some((request) => request.path === MAIN_STYLES)))
  if (engine === 'webkit') await opened(page)
  // In this order: letting one go takes away whatever holds the path.
  failFirst()
  const failAgain = site.hold(MAIN_STYLES)
  await opened(page)
  return failAgain
}

/**
 * The main stylesheet fails after the app is in the page: WebKit puts it there without waiting for its styles, and Chromium
 * once the first ask for them has failed.
 */
async function lateStylesheet(
  browser,
  engine,
) {
  const where = `${engine}, a stylesheet of the start that fails late`
  const path = MAIN_STYLES
  const site = await newSite()
  /** Only Chromium shows the app before the second ask has ended; WebKit has it in the page and draws nothing. */
  const usedWithoutStyles = async () => {
    const typed = await newPage(browser, { reloads: true })
    site.state.failing.set(path, 'page')
    site.state.slow.delete(path)
    const failAgain = await openWithoutStyles(engine, site, typed.page)
    await startTyping(typed.page)
    failAgain()
    const said = await until(() => covered(typed.page))
    await typed.page.waitForTimeout(1_500)
    check(
      where,
      'under a form that was opened meanwhile says so, with no reload',
      said && typed.loads.count === 1,
      `${typed.loads.count} loads; ${await onScreen(typed.page)}`,
    )
    site.state.failing.delete(path)
    await retryButton(typed.page).last().click()
    await until(async () => !(await covered(typed.page)))
    check(
      where,
      'and a press that gets it gives the form back as it was',
      typed.loads.count === 1 &&
        (await styled(typed.page)) &&
        (await description(typed.page).inputValue()) === 'Dinner with Ana',
      `${typed.loads.count} loads; ${await onScreen(typed.page)}`,
    )
    await typed.context.close()
  }
  try {
    for (const worker of [false, true]) {
      const visit = worker ? 'with a worker whose copy of it is gone' : 'on a first visit'
      const { context, page, loads } = await newPage(browser, { reloads: true, worker })
      if (worker) {
        await page.goto(site.origin)
        await page.evaluate(() => navigator.serviceWorker.ready)
        await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
        await page.evaluate(async (gone) => {
          for (const name of await caches.keys()) {
            const cache = await caches.open(name)
            for (const request of await cache.keys()) if (request.url.includes(gone)) await cache.delete(request)
          }
        }, path)
      }
      const before = loads.count
      site.state.failing.set(path, 'page')
      site.slow(path, 400)
      await page.goto(site.origin)
      const said = await until(async () => (await covered(page)) && loads.count === before + 2)
      await page.waitForTimeout(2_000)
      check(
        where,
        `${visit}, and goes on failing reloads the page once, and then says so`,
        said && (await told(page)) === UNREACHABLE && loads.count === before + 2,
        `${loads.count - before} loads; ${await onScreen(page)}`,
      )
      site.state.failing.delete(path)
      await retryButton(page).last().click()
      check(
        where,
        `${visit}, and the app is there, with its styles, once a press gets it`,
        (await until(async () => !(await covered(page)) && (await styled(page)))) && loads.count === before + 2,
        `${loads.count - before} loads; ${await onScreen(page)}`,
      )
      await context.close()
    }

    if (engine === 'chromium') await usedWithoutStyles()
    site.state.slow.delete(path)
    const offline = await newPage(browser, { reloads: true })
    site.state.failing.set(path, 'cut')
    const goOffline = await openWithoutStyles(engine, site, offline.page)
    for (const gone of ['/', ...built.map((file) => `/assets/${file}`)]) site.state.failing.set(gone, 'cut')
    goOffline()
    const still = await until(() => covered(offline.page))
    const pressedAt = site.state.requests.length
    await retryButton(offline.page).last().click()
    // The message's own button is off until the press has come to nothing, however long that takes. `told` would be content
    // with the one of the app underneath.
    const back = startMessage(offline.page).locator('button:not([aria-disabled=true])')
    const over = await until(async () => (await back.count()) > 0)
    // One that was asked for and came to nothing leaves the same page on the screen, so the server is asked too.
    const reloads = site.state.requests.slice(pressedAt).filter(({ path, mode }) => path === '/' && mode === 'navigate')
    check(
      where,
      'with the network gone says so, and a press keeps the page',
      still && over && (await told(offline.page)) === UNREACHABLE && reloads.length === 0 && offline.loads.count === 1,
      `${reloads.length} reloads asked for, ${offline.loads.count} loads; ${await onScreen(offline.page)}`,
    )
    await offline.context.close()
  } finally {
    await site.close()
  }
}

/** A stylesheet that is only slow. A press on the button leaves it to come, since a second ask would start it over. */
async function pressedWhileComing(
  browser,
  engine,
) {
  const tries = [['the stylesheet', false]]
  // Only Chromium shows the app, to type in, before the second ask has ended.
  if (engine === 'chromium') tries.push(['the second ask for the stylesheet, with something typed', true])
  await Promise.all(
    tries.map(async ([what, typed]) => {
      const where = `${engine}, pressed while ${what} is on its way`
      const site = await newSite()
      const { context, page, loads } = await newPage(browser, { reloads: true })
      try {
        let answer
        if (typed) {
          site.state.failing.set(MAIN_STYLES, 'page')
          answer = await openWithoutStyles(engine, site, page)
          site.state.failing.delete(MAIN_STYLES)
          await startTyping(page)
        } else {
          answer = site.hold(MAIN_STYLES)
          await page.goto(site.origin, { waitUntil: 'commit' })
        }
        const said = await until(() => covered(page), 20_000)
        const asks = () => site.state.requests.filter((request) => request.path === MAIN_STYLES).length
        const before = asks()
        await retryButton(page).last().click()
        await page.waitForTimeout(10_000)
        const left = asks() === before
        answer()
        const there = await until(async () => !(await covered(page)) && (await styled(page)) && (await opened(page)))
        const kept = !typed || (await description(page).inputValue()) === 'Dinner with Ana'
        check(
          where,
          'it is left to come, and the app is there with it, as it was',
          said && left && there && kept && loads.count === 1,
          `told: ${said}, left: ${left}, kept: ${kept}, ${loads.count} loads; ${await onScreen(page)}`,
        )
      } finally {
        await context.close()
        await site.close()
      }
    }),
  )
}

/** The same app under other file names, as the next deploy leaves it. */
function nextDeploy(dir) {
  cpSync(DIST, dir, { recursive: true })
  const files = readdirSync(join(DIST, 'assets')).filter((name) => /\.(js|css|svg|png)$/.test(name))
  const renamed = new Map(files.map((file) => [file, file.replace(/-(.{8})\.(\w+)$/, '-next$1.$2')]))
  const rewrite = (path) => {
    let text = readFileSync(path, 'utf8')
    for (const [from, to] of renamed) text = text.replaceAll(from, to)
    writeFileSync(path, text)
  }
  for (const [from, to] of renamed) {
    if (/\.(js|css)$/.test(from)) rewrite(join(dir, 'assets', from))
    renameSync(join(dir, 'assets', from), join(dir, 'assets', to))
  }
  rewrite(join(dir, 'index.html'))
  rewrite(join(dir, 'sw.js'))
  return dir
}

const startFile = (page) => page.evaluate(() => document.querySelector('script[type=module][src]').src)

/** A page left open while a new version replaced the one it is made of. */
async function afterADeploy(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, a page left open across a deploy`
  const site = await newSite()
  const { context, page, loads } = await newPage(browser, { reloads: true })
  try {
    await page.goto(site.origin)
    await settled(page)
    const old = await startFile(page)
    site.state.root = nextDeploy(join(tmp, `next-${engine}`))
    await nav(page, 'Analytics')
    await until(() => Promise.resolve(loads.count === 2))
    const works = (await opened(page)) && (await reach(page, stopNamed('Analytics')))
    check(
      where,
      'gets the new version when it needs a file that is gone',
      works && (await startFile(page)) !== old,
      await onScreen(page),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** A deploy reaches the server a file at a time, so a new worker can be there before a file it saves. */
async function updateMissingAFile(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, an update with a file missing`
  const site = await newSite()
  const { context, page } = await newPage(browser, { reloads: true, worker: true })
  const saved = () =>
    page.evaluate(async () => {
      const found = []
      for (const name of await caches.keys())
        for (const request of await (await caches.open(name)).keys()) {
          const answer = await (await caches.open(name)).match(request)
          if (
            /\.(js|css)$/.test(new URL(request.url).pathname) &&
            /html/.test(answer.headers.get('content-type') ?? '')
          )
            found.push(request.url)
        }
      return found
    })
  try {
    await page.goto(site.origin)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    await opened(page)
    // Left while it still fetches, the page can crash WebKit on Linux (`signInLeftElsewhere`).
    await quiet(site)
    // Only a page opened under a worker is loaded again when another takes its place.
    await page.goto(site.origin)
    await settled(page)
    const old = await startFile(page)
    const next = nextDeploy(join(tmp, `missing-${engine}`))
    const gone = `/assets/${built.find((file) => file.startsWith('GoalsTab-') && file.endsWith('.js')).replace('GoalsTab-', 'GoalsTab-next')}`
    site.state.failing.set(gone, 'page')
    site.state.root = next
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update())).catch(() => undefined)
    await until(() => Promise.resolve(site.state.requests.some((request) => request.path === gone)))
    await page.waitForTimeout(1_500)
    check(
      where,
      'does not save the app’s page in the file’s place',
      (await saved()).length === 0,
      (await saved()).join(),
    )
    check(
      where,
      'leaves the version that works in place',
      (await startFile(page)) === old && (await reach(page, stopNamed('Goals'))),
      await onScreen(page),
    )
    site.state.failing.clear()
    // An unsaved draft in Goals holds the reload back.
    await nav(page, 'Dashboard')
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update())).catch(() => undefined)
    check(
      where,
      'and the next attempt lands',
      await until(async () => (await startFile(page)) !== old, 20_000),
      await onScreen(page),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** No network on a first visit, before the worker has the files: a reload would put the browser's own error there. */
async function offlineOnAFirstVisit(
  browser,
  engine,
) {
  const where = `${engine}, offline on a first visit`
  const site = await newSite()
  const { context, page, loads } = await newPage(browser, { reloads: true })
  try {
    await page.goto(site.origin)
    await settled(page)
    await site.takeDown()
    await nav(page, 'Analytics')
    check(
      where,
      'a screen that cannot load says so, and the app stays',
      (await outcome(page, stopNamed('Analytics'))) === "Couldn't load this screen" && loads.count === 1,
      `${loads.count} loads; ${await onScreen(page)}`,
    )
    await retryButton(page).last().click()
    await page.waitForTimeout(1_000)
    check(
      where,
      'pressing Reload keeps the app and the message',
      (await until(async () => (await told(page)) !== null)) && loads.count === 1,
      `${loads.count} loads; ${await onScreen(page)}`,
    )
    await nav(page, 'Dashboard')
    check(where, 'and the rest of the app still works', await opened(page), await onScreen(page))
    await site.bringUp()
    await nav(page, 'Analytics')
    await until(async () => (await told(page)) !== null)
    await retryButton(page).last().click()
    check(
      where,
      'with the network back, pressing it gets the screen',
      await until(async () => {
        // In its place, or on the Dashboard once the page has loaded again.
        if (await stopNamed('Analytics').there(page).isVisible()) return true
        if (await page.getByText('Recent activity').isVisible()) await nav(page, 'Analytics')
        return false
      }),
      await onScreen(page),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** A connection that takes the request and says nothing: no failure is ever reported. */
async function filesThatNeverCome(
  browser,
  engine,
) {
  await Promise.all(
    [
      ['the start', fileOf('index'), stopNamed('Dashboard')],
      ['the start, the stylesheet,', MAIN_STYLES, stopNamed('Dashboard')],
      ['a screen', fileOf('AnalyticsTab'), stopNamed('Analytics')],
    ].map(async ([what, path, stop]) => {
      const where = `${engine}, ${what} whose file does not come`
      const site = await newSite()
      const release = site.hold(path)
      const { context, page } = await newPage(browser)
      try {
        await page.goto(site.origin, { waitUntil: 'commit' })
        if (stop.name !== 'Dashboard') {
          await opened(page)
          await openStop(page, stop)
        }
        check(
          where,
          'says so within 20 seconds, with a button',
          await until(async () => (await told(page)) !== null, 20_000),
          await onScreen(page),
        )
        // WebKit can hold back painting while a page loads, and what is in the page is then not on the screen.
        const painted = page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => resolve(true))
              setTimeout(() => resolve(false), 2_000)
            }),
        )
        check(where, 'and it is painted', await painted)
        release()
        check(
          where,
          'and opens by itself when it comes after all',
          // Together: the app is under the message before its styles have come, and the message goes when they have.
          await until(
            async () => (await stop.there(page).isVisible()) && (await told(page)) === null && !(await covered(page)),
          ),
          await onScreen(page),
        )
      } finally {
        release()
        await context.close()
        await site.close()
      }
    }),
  )
}

/** What a reload would throw away: the app does not reload itself then, and asks before it does so for the person. */
async function unsavedEdits(
  browser,
  engine,
) {
  const where = `${engine}, unsaved edits in Goals`
  const site = await newSite()
  site.state.failing.set(fileOf('SpreadChart'), 'page')
  const { context, page, loads } = await newPage(browser, { reloads: true })
  let browserAsked = 0
  page.on('dialog', (dialog) => {
    browserAsked += 1
    void dialog.accept()
  })
  const asks = () => page.getByRole('button', { name: 'Stay' }).isVisible()
  try {
    await page.goto(site.origin)
    await opened(page)
    await nav(page, 'Goals')
    const slider = page.getByRole('slider').first()
    await slider.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    const edited = await slider.inputValue()
    await slider.blur()
    await openStop(page, stopNamed('the spread card'))
    check(
      where,
      'a card that cannot load says so, with no reload of its own',
      (await until(async () => (await told(page)) === 'This card could not be shown.')) && loads.count === 1,
      `${loads.count} loads; ${await onScreen(page)}`,
    )
    await retryButton(page).last().click()
    check(where, 'pressing Reload asks before it drops them', await until(asks), await onScreen(page))
    await page.getByRole('button', { name: 'Stay' }).click()
    await until(async () => !(await asks()))
    check(
      where,
      'and Stay keeps them',
      loads.count === 1 && (await slider.inputValue()) === edited,
      `${loads.count} loads, ${await slider.inputValue()} and not ${edited}`,
    )
    await retryButton(page).last().click()
    await until(asks)
    await page.getByRole('button', { name: 'Leave' }).click()
    check(
      where,
      'and Leave reloads, asked once and not again by the browser',
      (await until(() => Promise.resolve(loads.count === 2))) && (await opened(page)) && browserAsked === 0,
      `${loads.count} loads, the browser asked ${browserAsked} times; ${await onScreen(page)}`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

async function startTyping(page) {
  await pressAdd(page)
  await description(page).fill('Dinner with Ana')
}

/** A press on the button waits for the server, and the app can be used meanwhile: what is typed then is not thrown away. */
async function typedAfterAPress(
  browser,
  engine,
) {
  const cases = {
    'after Try again on a card': async ({ page, site }) => {
      site.state.failing.set(fileOf('ReviewCard'), 'page')
      await page.goto(site.origin)
      await opened(page)
      await until(async () => (await told(page)) !== null)
      site.slow('/', 2_000)
      await retryButton(page).last().click()
    },
    'after Reload on a screen that was then left': async ({ page, site }) => {
      site.state.failing.set(fileOf('AnalyticsTab'), 'page')
      await page.goto(site.origin)
      await opened(page)
      await nav(page, 'Analytics')
      await until(async () => (await told(page)) !== null)
      site.slow('/', 2_000)
      await retryButton(page).last().click()
      // Left any earlier, and the press has not got as far as asking.
      await until(() => Promise.resolve(site.state.requests.filter(({ path }) => path === '/').length > 1))
      await nav(page, 'Dashboard')
    },
    'after Try again on a start that then went on by itself': async ({ page, site }) => {
      const release = site.hold(fileOf('index'))
      await page.goto(site.origin, { waitUntil: 'commit' })
      await until(async () => (await told(page)) !== null, 20_000)
      site.slow('/', 3_000)
      await retryButton(page).last().click()
      release()
      await opened(page)
    },
  }
  await Promise.all(
    Object.entries(cases).map(async ([what, press]) => {
      const where = `${engine}, an expense typed ${what}`
      const site = await newSite()
      const { context, page, loads } = await newPage(browser)
      const asks = () => site.state.requests.filter(({ path }) => path === '/').length
      try {
        await press({ page, site })
        await startTyping(page)
        await until(() => Promise.resolve(asks() > 1))
        await page.waitForTimeout(5_000)
        check(
          where,
          'is still there when the server has answered',
          loads.count === 1 && asks() === 2 && (await description(page).inputValue()) === 'Dinner with Ana',
          `${loads.count} loads, ${asks()} asks; ${await onScreen(page)}`,
        )
      } finally {
        await context.close()
        await site.close()
      }
    }),
  )
}

/** The reload has begun and the server takes its time: the old page is on the screen until it answers. */
async function usedWhileReloading(
  browser,
  engine,
) {
  const where = `${engine}, a reload the server does not answer`
  const site = await newSite()
  site.state.failing.set(fileOf('ReviewCard'), 'page')
  const { context, page, loads } = await newPage(browser)
  try {
    await page.goto(site.origin)
    await opened(page)
    await until(async () => (await told(page)) !== null)
    const add = await page.getByRole('button', { name: 'Add transaction', exact: true }).first().boundingBox()
    const release = site.hold('navigate /')
    await retryButton(page).last().click()
    const navigations = () => site.state.requests.filter(({ path, mode }) => path === '/' && mode === 'navigate').length
    await until(() => Promise.resolve(navigations() === 2))
    // By position: anything that asks the page waits for the load that is under way.
    await page.mouse.click(add.x + add.width / 2, add.y + add.height / 2)
    await page.waitForTimeout(11_000)
    // A reload that was not called off would hold this back for as long as the server does.
    const formOpened = await Promise.race([
      page.getByRole('dialog').count(),
      new Promise((resolve) => setTimeout(() => resolve('no answer from the page'), 5_000)),
    ])
    check(where, 'takes no input while it waits', navigations() === 2 && formOpened === 0, `form: ${formOpened}`)
    await startTyping(page)
    release()
    await page.waitForTimeout(1_500)
    check(
      where,
      'is called off, and the page can be used again',
      loads.count === 1 && (await description(page).inputValue()) === 'Dinner with Ana',
      `${loads.count} loads; ${await onScreen(page)}`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** The edits that held an update back are put back by hand: it lands, with nothing left for the browser to ask about. */
async function updateAfterEdits(
  browser,
  engine,
) {
  const where = `${engine}, an update that waited for edits in Goals`
  const site = await newSite()
  const { context, page, loads } = await newPage(browser, { reloads: true, worker: true })
  let browserAsked = 0
  page.on('dialog', (dialog) => {
    browserAsked += 1
    void dialog.accept()
  })
  try {
    await page.goto(site.origin)
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    await opened(page)
    // Left while it still fetches, the page can crash WebKit on Linux (`signInLeftElsewhere`).
    await quiet(site)
    // Only a page opened under a worker is loaded again when another takes its place.
    await page.goto(site.origin)
    await opened(page)
    const from = loads.count
    await nav(page, 'Goals')
    const slider = page.getByRole('slider').first()
    await slider.focus()
    await page.keyboard.press('ArrowRight')
    // The slider shows its new value a few milliseconds before the app counts the edit and holds the update for it.
    await until(() => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))))
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')))
    await page.waitForTimeout(1_500)
    const waited = loads.count === from
    await page.keyboard.press('ArrowLeft')
    const landed = await until(() => Promise.resolve(loads.count > from))
    check(
      where,
      'lands once they are gone, and the browser does not ask',
      waited && landed && browserAsked === 0,
      `waited ${waited}, landed ${landed}, asked ${browserAsked} times`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** A script of a browser extension, or one the host adds. The app starts without it. */
async function somebodyElsesScript(
  browser,
  engine,
) {
  const where = `${engine}, a script that is not the app’s`
  const site = await newSite()
  // Its address is not the app's, so the Content-Security-Policy is what stops it.
  site.state.expectRefused = ({ blocked }) => blocked.startsWith('http://127.0.0.1:9')
  const { context, page, loads } = await newPage(browser, { reloads: true })
  await context.addInitScript(() => {
    const add = () => {
      if (!document.head) return void setTimeout(add, 0)
      const script = document.createElement('script')
      script.src = 'http://127.0.0.1:9/beacon.js'
      script.onerror = () => (window.beaconFailed = true)
      document.head.append(script)
    }
    add()
  })
  try {
    await page.goto(site.origin)
    await opened(page)
    const failed = await until(() => page.evaluate(() => window.beaconFailed === true))
    await page.waitForTimeout(1_500)
    await startTyping(page).catch(() => undefined)
    check(
      where,
      'can fail without a word, and without a reload',
      failed && loads.count === 1 && (await told(page)) === null && (await description(page).isVisible()),
      `failed: ${failed}, ${loads.count} loads; ${await onScreen(page)}`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** While a deploy spreads the server can hand out two versions in turn. */
async function twoBuildsInTurn(
  browser,
  engine,
  tmp,
) {
  const where = `${engine}, two versions in turn, each without a file of the start`
  const other = join(tmp, `other-${engine}`)
  cpSync(DIST, other, { recursive: true })
  const index = join(other, 'index.html')
  writeFileSync(index, readFileSync(index, 'utf8').replace(new RegExp(`\\([\`'"]${BUILD}[\`'"]\\)`), '("another")'))
  // Its policy names its own script, as a build's does.
  const headers = join(other, '_headers')
  const script = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(index, 'utf8'))[1]
  const hash = createHash('sha256').update(script).digest('base64')
  writeFileSync(headers, readFileSync(headers, 'utf8').replace(/'sha256-[^']+'/, `'sha256-${hash}'`))
  const site = await newSite()
  site.state.failing.set(fileOf('index'), 'page')
  const { context, page, loads } = await newPage(browser, { reloads: true })
  page.on('domcontentloaded', () => (site.state.root = site.state.root === DIST ? other : DIST))
  try {
    await page.goto(site.origin)
    const said = await until(async () => (await told(page)) === UNREACHABLE && loads.count === 3)
    await page.waitForTimeout(1_500)
    check(where, 'reload once each, and then say so', said && loads.count === 3, `${loads.count} loads`)
  } finally {
    await context.close()
    await site.close()
  }
}

/** The server answers with an error for everything: what works is worth more than its error page. */
async function serverInTrouble(
  browser,
  engine,
) {
  const where = `${engine}, a server that answers 503`
  const site = await newSite()
  const { context, page, loads } = await newPage(browser, { reloads: true })
  try {
    await page.goto(site.origin)
    await settled(page)
    site.state.failing.set(fileOf('AnalyticsTab'), 503)
    site.state.failing.set('/', 503)
    await nav(page, 'Analytics')
    const said = (await outcome(page, stopNamed('Analytics'))) === "Couldn't load this screen"
    await retryButton(page).last().click()
    await page.waitForTimeout(1_500)
    await nav(page, 'Dashboard')
    check(
      where,
      'keeps the app, with and without a press',
      said && (await opened(page)) && loads.count === 1,
      `${loads.count} loads; ${await onScreen(page)}`,
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** The setup box of somebody new, who has nothing else to look at. */
async function setupBox(
  browser,
  engine,
) {
  const where = `${engine}, the setup box`
  const site = await newSite({ ...demoDataset(new Date()), categories: [], accounts: [], transactions: [] })
  const path = fileOf('OnboardingWizard')
  site.state.failing.set(path, 'page')
  const { context, page } = await newPage(browser)
  try {
    await page.goto(site.origin)
    check(
      where,
      'that does not load says so',
      await until(async () => (await told(page)) === "Couldn't load this screen"),
      await onScreen(page),
    )
    site.state.failing.clear()
    await retryButton(page).last().click()
    check(
      where,
      'and opens when asked again',
      await until(() => page.getByRole('dialog', { name: 'Welcome' }).isVisible()),
      await onScreen(page),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** The four figures the Dashboard opens on, each with its name. */
const openingFigures = (page) =>
  page.evaluate(() =>
    ['Expenses', 'Income', 'Net saving', 'Invested'].map((name) => {
      const label = [...document.querySelectorAll('main span, main div, main p')].find(
        (el) => el.children.length === 0 && el.textContent.trim() === name,
      )
      return `${name} ${label?.nextElementSibling?.textContent}`
    }),
  )

/** The ledger with a payment in each of the `count` months before its own. The first of them is in no typical month. */
function withMonthsBefore(
  dataset,
  count,
) {
  const [newest] = dataset.transactions
  const [year, month] = newest.budgetMonth.split('-').map(Number)
  const before = Array.from({ length: count }, (_, i) => {
    const budgetMonth = new Date(Date.UTC(year, month - 2 - i, 1)).toISOString().slice(0, 7)
    return { ...newest, id: 5_000 + i, date: `${budgetMonth}-05`, budgetMonth, amountCents: 10_000 * (i + 1) }
  })
  return { ...dataset, transactions: [...dataset.transactions, ...before] }
}

/**
 * The month's chart is only on a phone, and only its own place may say it is missing: the figures do not wait for it. The
 * choice of what the month is set against is the chart's, so it is there with the chart and not without it, and choosing
 * reads the rows the ledger already holds: the server is asked for nothing.
 */
async function dashboardChartOnAPhone(
  browser,
  engine,
) {
  const path = fileOf('MonthChart')
  const chart = (page) => page.getByRole('img', { name: /^Spending by day/ })
  const choice = (page) => page.getByRole('radiogroup', { name: 'Compare the month with' })
  const dashedLine = (page) => page.locator('main [class*="_key_"] li').nth(1).textContent()
  const site = await newSite(withMonthsBefore(demoDataset(new Date()), 3))
  try {
    const healthy = await newPage(browser, { width: 393 })
    await healthy.page.goto(site.origin)
    const drawn = await until(() => chart(healthy.page).isVisible())
    const figures = await openingFigures(healthy.page)
    check(
      engine,
      'a phone’s Dashboard has its chart and four figures',
      drawn && figures.every((f) => /\d/.test(f)),
      `${figures}`,
    )
    // At rest first: what the page asks for as it opens is not the choice's doing, and the months that are still to come
    // are in the average once they have.
    await settled(healthy.page)
    await until(() => Promise.resolve(site.state.requests.some(({ path }) => path === fileOf('TransactionModalReady'))))
    await quiet(site)
    const typical = await dashedLine(healthy.page)
    check(engine, 'the chart is set against a typical month', /^\d+-month average/.test(typical), typical)
    const mark = site.state.requests.length
    await choice(healthy.page).getByRole('radio', { name: 'Last month' }).click()
    const before = await until(async () => !/average/.test(await dashedLine(healthy.page)))
    await choice(healthy.page).getByRole('radio', { name: 'Average' }).click()
    const back = await until(async () => (await dashedLine(healthy.page)) === typical)
    await healthy.page.waitForTimeout(1_000)
    const asked = site.state.requests.slice(mark).map((request) => request.path)
    check(
      engine,
      'the month before and the typical month are drawn in turn',
      before && back,
      await onScreen(healthy.page),
    )
    check(engine, 'choosing between them asks the server for nothing', asked.length === 0, `${asked}`)
    check(engine, 'and changes no figure', `${await openingFigures(healthy.page)}` === `${figures}`, `${figures}`)
    await healthy.context.close()
    for (const how of ['page', 503, 'cut']) {
      const where = `${engine}, a phone’s Dashboard without its chart (${how})`
      site.state.failing.set(path, how)
      const { context, page } = await newPage(browser, { width: 393 })
      await page.goto(site.origin)
      const said = await until(async () => (await told(page)) === 'The chart did not load.')
      check(where, 'says so in its place, with a button', said, await onScreen(page))
      check(
        where,
        'offers no choice of a line that is not drawn',
        (await choice(page).count()) === 0,
        await onScreen(page),
      )
      const now = await openingFigures(page)
      check(where, 'shows the same four figures', `${now}` === `${figures}`, `${now} for ${figures}`)
      check(where, 'and the rest of the screen', await settled(page), await onScreen(page))
      site.state.failing.delete(path)
      await retryButton(page).last().click()
      check(where, 'draws it when asked again', await until(() => chart(page).isVisible()), await onScreen(page))
      check(where, 'with the choice of its line', await until(() => choice(page).isVisible()), await onScreen(page))
      await context.close()
    }
  } finally {
    await site.close()
  }
}

const rowOf = (who) => `Only for ${who.sub}`
function ledgerOf(who) {
  const dataset = demoDataset(new Date())
  dataset.transactions[0].description = rowOf(who)
  return dataset
}

async function startOwnSignIn() {
  const signIn = await startSignIn()
  signIn.setFree(true)
  signIn.setStarted(true)
  const site = await startSite({ root: DIST, signIn })
  const as = (who) => {
    signIn.person = who
    serveLedgerParts(site, ledgerOf(who), who.sub)
  }
  return { signIn, site, as, close: () => Promise.all([site.close(), signIn.close()]) }
}

const sees = (
  page,
  text,
) => until(() => page.getByText(text).first().isVisible())

/**
 * As far as the provider's page, whose way back is returned with what the browser has kept. The person comes back in a
 * browser that has none of the app's files, as an installed app can be: it finds the trip in what every tab shares.
 */
async function leaveForProvider(
  browser,
  own,
) {
  const { page, context } = await newPage(browser)
  await page.goto(own.site.origin)
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  const back = await page.locator('#agree').getAttribute('href')
  const storageState = await context.storageState()
  await context.close()
  return { back, storageState }
}

async function signInReturn(
  browser,
  engine,
) {
  const where = `${engine}, back from a sign-in whose code does not load`
  const own = await startOwnSignIn()
  own.as(ANA)
  const { back, storageState } = await leaveForProvider(browser, own)
  own.site.state.failing.set(fileOf('signInFlow'), 'page')
  const { page, context, loads } = await newPage(browser, { storageState })
  const kept = () => page.evaluate(() => sessionStorage.getItem('keel:sign-in-return'))
  const says = () => until(async () => (await told(page)) === UNREACHABLE)
  try {
    await page.goto(back)
    check(where, 'says so, with a button', await says(), await onScreen(page))
    check(where, 'with nothing of it in the address', !page.url().includes('#'), page.url())
    const from = loads.count
    await retryButton(page).click()
    await until(() => Promise.resolve(loads.count > from))
    check(where, 'pressed while it still fails, says it again', await says(), await onScreen(page))
    own.site.state.failing.clear()
    await retryButton(page).click()
    check(where, 'pressed once it loads, the sign-in is finished', await sees(page, rowOf(ANA)), await onScreen(page))
    check(where, 'and nothing of it is kept', (await kept()) === null && !page.url().includes('#'), page.url())
  } finally {
    await context.close()
    await own.close()
  }
}

async function signInReturnRecovers(
  browser,
  engine,
) {
  const where = `${engine}, back from a sign-in whose code fails to load once`
  const own = await startOwnSignIn()
  own.as(ANA)
  const { back, storageState } = await leaveForProvider(browser, own)
  own.site.state.failing.set(fileOf('signInFlow'), 'page')
  const { page, context, loads } = await newPage(browser, { storageState, reloads: true })
  page.on('request', (request) => {
    if (request.isNavigationRequest() && loads.count === 1) own.site.state.failing.clear()
  })
  try {
    await page.goto(back)
    check(
      where,
      'is signed in with nothing pressed, after one reload',
      (await sees(page, rowOf(ANA))) && loads.count === 2,
      `${loads.count} loads; ${await onScreen(page)}`,
    )
  } finally {
    await context.close()
    await own.close()
  }
}

/** While the message is up, somebody else signs in from another tab: theirs is the sign-in that counts. */
async function signInReturnAfterSomeoneElse(
  browser,
  engine,
) {
  const where = `${engine}, back from a sign-in, after somebody else has signed in`
  const own = await startOwnSignIn()
  own.as(ANA)
  const { back, storageState } = await leaveForProvider(browser, own)
  own.site.state.failing.set(fileOf('signInFlow'), 'page')
  const { page, context } = await newPage(browser, { storageState })
  try {
    await page.goto(back)
    check(where, 'the first says it cannot go on', await until(async () => (await told(page)) === UNREACHABLE))
    own.site.state.failing.clear()
    own.as(BEN)
    const other = await context.newPage()
    await other.goto(own.site.origin)
    await other.getByRole('button', { name: 'Continue with Google' }).click()
    await other.locator('#agree').click()
    await sees(other, rowOf(BEN))
    await retryButton(page).click()
    check(
      where,
      'the page opens for them',
      (await sees(page, rowOf(BEN))) && (await page.getByText(rowOf(ANA)).count()) === 0,
      await onScreen(page),
    )
    check(where, 'and so does the tab they signed in from', await sees(other, rowOf(BEN)), await onScreen(other))
  } finally {
    await context.close()
    await own.close()
  }
}

async function signInScreen(
  browser,
  engine,
) {
  for (const name of ['SignInScreen', 'signInFlow']) {
    const where = `${engine}, the sign-in screen without ${name}`
    const own = await startOwnSignIn()
    own.site.state.failing.set(fileOf(name), 'page')
    const { page, context } = await newPage(browser)
    try {
      await page.goto(own.site.origin)
      check(
        where,
        'says so, with a button',
        await until(async () => (await told(page)) === UNREACHABLE),
        await onScreen(page),
      )
      own.site.state.failing.clear()
      await retryButton(page).click()
      check(where, 'and the screen comes when asked again', await sees(page, 'Sign in to Keel'), await onScreen(page))
    } finally {
      await context.close()
      await own.close()
    }
  }
}

/** The screen somebody with no ledger gets in place of the app, so they have nothing else to press. */
async function newLedgerScreen(
  browser,
  engine,
) {
  for (const name of ['NewLedgerScreen', 'endSession']) {
    const where = `${engine}, the new ledger's screen without ${name}`
    const own = await startOwnSignIn()
    own.signIn.setStarted(false)
    own.site.state.failing.set(fileOf(name), 'page')
    const { page, context } = await newPage(browser)
    try {
      await page.goto(own.site.origin)
      await page.getByRole('button', { name: 'Continue with Google' }).click()
      await page.locator('#agree').click()
      check(
        where,
        'says so, with a button',
        await until(async () => (await told(page)) === UNREACHABLE),
        await onScreen(page),
      )
      own.site.state.failing.clear()
      await retryButton(page).click()
      check(where, 'and the screen comes when asked again', await sees(page, 'A new ledger'), await onScreen(page))
    } finally {
      await context.close()
      await own.close()
    }
  }
}

/** Signs `who` in by the screen's own button, as far as the app open on their ledger. */
async function signInAs(
  own,
  page,
  who,
) {
  own.as(who)
  await page.goto(own.site.origin)
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await page.locator('#agree').click()
  return sees(page, rowOf(who))
}

/** A browser in which `who` is signed in and that has none of the app's files: WebKit would not ask again for one it has. */
async function signedIn(
  browser,
  own,
  who,
) {
  const { page, context } = await newPage(browser)
  await signInAs(own, page, who)
  const storageState = await context.storageState()
  await context.close()
  return newPage(browser, { storageState })
}

/** The section of Settings that signs out, at a host of the app's own sign-in. */
async function settingsAccount(
  browser,
  engine,
) {
  // Its own file, and one it shares with other parts, which only a reload gets.
  for (const name of ['SessionSetting', 'Notice', 'endSession', 'useDeleteAccount'])
    await settingsAccountWithout(browser, engine, name)
  for (const name of ['DeleteAccountWindow', 'useStandsStill']) await deleteWindowWithout(browser, engine, name)
}

/** The window that deletes the account, from its own files, which only Delete account asks for. */
async function deleteWindowWithout(
  browser,
  engine,
  name,
) {
  const where = `${engine}, Delete account without ${name}`
  const own = await startOwnSignIn()
  const { page, context } = await signedIn(browser, own, ANA)
  const press = () => page.getByRole('button', { name: 'Delete account', exact: true }).first().click()
  try {
    own.site.state.failing.set(fileOf(name), 'page')
    await page.goto(own.site.origin)
    await sees(page, rowOf(ANA))
    await nav(page, 'Settings')
    await page.getByRole('tab', { name: 'Account' }).click()
    await press()
    check(where, 'says so, with a button', await until(async () => (await told(page)) !== null), await onScreen(page))
    own.site.state.failing.clear()
    await retryButton(page).last().click()
    const sheet = page.getByRole('heading', { name: 'Delete your Keel account?' })
    // In its place, or on the Dashboard once the page has loaded again.
    const there = await until(async () => {
      if (await sheet.isVisible()) return true
      if (await page.getByText('Recent activity').isVisible()) {
        await nav(page, 'Settings')
        await page.getByRole('tab', { name: 'Account' }).click()
        await press()
      }
      return false
    })
    check(where, 'and opens when asked again', there, await onScreen(page))
  } finally {
    await context.close()
    await own.close()
  }
}

async function settingsAccountWithout(
  browser,
  engine,
  name,
) {
  const where = `${engine}, Settings, Account without ${name}`
  const own = await startOwnSignIn()
  const { page, context } = await signedIn(browser, own, ANA)
  const open = async () => {
    await nav(page, 'Settings')
    await page.getByRole('tab', { name: 'Account' }).click()
  }
  try {
    own.site.state.failing.set(fileOf(name), 'page')
    await page.goto(own.site.origin)
    await sees(page, rowOf(ANA))
    await open()
    check(where, 'says so, with a button', await until(async () => (await told(page)) === UNREACHABLE))
    own.site.state.failing.clear()
    await retryButton(page).click()
    const out = page.getByRole('button', { name: 'Sign out', exact: true })
    // In its place, or on the Dashboard once the page has loaded again.
    const there = await until(async () => {
      if (await out.isVisible()) return true
      if (await page.getByText('Recent activity').isVisible()) await open()
      return false
    })
    check(where, 'and opens when asked again', there, await onScreen(page))
  } finally {
    await context.close()
    await own.close()
  }
}

const NOT_SAVED = 'Not saved: your sign-in has ended.'
const ENDED = 'Your sign-in has ended.'
const signInAgain = (page) => page.getByRole('button', { name: /^Sign in again:/ })
/** The sheet's own line, and not the same words on a card under it. */
const sheetSaidSo = (page) => until(() => page.getByRole('status').getByText(UNREACHABLE).isVisible())
const againSheet = (page) => page.getByRole('dialog', { name: 'Sign in again' })

/**
 * The session ends under a form, and its save is refused. Nothing that goes on loading, failing or answering under "Not
 * saved" may reload the page: not a button pressed before, and not the sheet that signs in again.
 */
async function notSavedForm(
  browser,
  engine,
) {
  const where = `${engine}, a form left open under "Not saved"`
  const own = await startOwnSignIn()
  const { site, signIn } = own
  const recommendations = SETS.three()
  site.state.api.set('/api/recommendations', { recommendations, next: null, openCount: recommendations.length })
  // The card can spend the one reload first, and then it is gone: the second part of this gives it back.
  const { page, context, loads } = await newPage(browser)
  const typed = () =>
    description(page)
      .inputValue()
      .catch(() => 'no form')
  try {
    site.state.failing.set(fileOf('ReviewCard'), 'page')
    site.state.failing.set(fileOf('SignInAgainSheet'), 'page')
    await signInAs(own, page, ANA)
    await until(async () => (await told(page)) === UNREACHABLE)
    const from = loads.count
    site.slow('/', 4_000)
    await retryButton(page).last().click()
    await startTyping(page)
    const form = page.getByRole('dialog')
    await form.locator('input[inputmode="decimal"]:visible').first().fill('12')
    signIn.loseSessions()
    await form.getByRole('button', { name: 'Add transaction' }).click()
    check(where, 'says so', await sees(page, NOT_SAVED), await onScreen(page))
    await page.evaluate(() => sessionStorage.removeItem('chunk-reload-build'))
    await page.waitForTimeout(6_000)
    check(
      where,
      'is as it was once the server has answered a button pressed before it',
      loads.count === from && (await typed()) === 'Dinner with Ana',
      `${loads.count - from} loads; ${await onScreen(page)}`,
    )
    await signInAgain(page).click()
    check(
      where,
      'the sheet that signs in again says that it did not load',
      await sheetSaidSo(page),
      await onScreen(page),
    )
    check(
      where,
      'and the form is still there, with nothing reloaded, and the way back in',
      loads.count === from && (await typed()) === 'Dinner with Ana' && (await sees(page, NOT_SAVED)),
      `${loads.count - from} loads; ${await onScreen(page)}`,
    )
    site.state.failing.clear()
    // The notice is back once the line has had its time.
    await signInAgain(page).click()
    check(
      where,
      'once its file loads, the next press opens it over the form',
      (await until(() => againSheet(page).isVisible())) &&
        loads.count === from &&
        (await typed()) === 'Dinner with Ana',
      `${loads.count - from} loads; ${await onScreen(page)}`,
    )
  } finally {
    await context.close()
    await own.close()
  }
}

const SHEET_PARTS = ['SignInAgainSheet-', 'SignInPanel-', 'signInFlow-', 'apple-logo-', 'google-g-']
/** Which of what the sheet is made of this page has fetched, from the server or from its worker. */
const sheetPartsHere = (page) =>
  page.evaluate((parts) => {
    const names = performance.getEntriesByType('resource').map(({ name }) => name.split('/').pop())
    return parts.filter((part) => names.some((name) => name.startsWith(part)))
  }, SHEET_PARTS)

/**
 * The same form when, by the time its save is refused, nothing more of the app can be fetched: the sheet that signs in
 * again has to be there already. A worker has the files too, until a release replaces them under a tab that is open.
 */
async function sheetWithNothingToFetch(
  browser,
  engine,
  tmp,
) {
  const all = readdirSync(join(DIST, 'assets')).map((file) => `/assets/${file}`)
  const failAll = (
    site,
    how,
  ) => all.forEach((file) => site.state.failing.set(file, how))
  const cases = [
    {
      name: 'the network gone',
      worker: false,
      before: (site) => failAll(site, 'cut'),
      after: (site) => site.takeDown(),
    },
    { name: 'a Wi-Fi that wants a sign-in', worker: false, before: (site) => failAll(site, 'away') },
    { name: 'a release since', worker: false, release: true },
    { name: 'a release since, with a worker', worker: true, release: true },
  ]
  await Promise.all(
    cases.map(async ({ name, worker, release, before, after }, i) => {
      const where = `${engine}, "Not saved" with ${name}`
      const own = await startOwnSignIn()
      const { page, context, loads } = await newPage(browser, { reloads: true, worker })
      try {
        if (worker) {
          // Before anyone signs in: a worker that becomes active while the page comes back may never take that page.
          // Every page from here on is opened under it, and only such a page is one that a release replaces it under.
          await page.goto(own.site.origin)
          await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
        }
        await signInAs(own, page, ANA)
        check(
          where,
          'the sheet is fetched once the app is open',
          await until(async () => (await sheetPartsHere(page)).length === SHEET_PARTS.length),
          (await sheetPartsHere(page)).join(),
        )
        await startTyping(page)
        const form = page.getByRole('dialog')
        await form.locator('input[inputmode="decimal"]:visible').first().fill('12')
        const from = loads.count
        if (release) own.site.state.root = nextDeploy(join(tmp, `sheet-${engine}-${i}`))
        if (worker) {
          await page.evaluate(async () => {
            const taken = new Promise((resolve) =>
              navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
            )
            await (await navigator.serviceWorker.getRegistration()).update()
            await taken
          })
          // It deletes the files of the version before as it takes over.
          const old = fileOf('SignInAgainSheet')
          await until(() => page.evaluate(async (file) => !(await caches.match(file)), old))
        }
        before?.(own.site)
        own.signIn.loseSessions()
        const pressed = await form
          .getByRole('button', { name: 'Add transaction' })
          .click()
          .then(
            () => true,
            () => false,
          )
        check(
          where,
          'the form is still there to be saved',
          pressed,
          `${loads.count - from} loads; ${await onScreen(page)}`,
        )
        if (!pressed) return
        check(where, 'says so', await sees(page, NOT_SAVED), await onScreen(page))
        await after?.(own.site)
        await signInAgain(page).click()
        const logos = againSheet(page).locator('[data-provider] img')
        check(
          where,
          'the sheet opens, with both logos',
          (await until(() => againSheet(page).isVisible())) &&
            (await until(() =>
              logos.evaluateAll((all) => all.length === 2 && all.every((img) => img.naturalWidth > 0)),
            )),
          await onScreen(page),
        )
        check(
          where,
          'over the form as it was typed, with nothing reloaded',
          loads.count === from && (await description(page).inputValue()) === 'Dinner with Ana',
          `${loads.count - from} loads; ${await onScreen(page)}`,
        )
      } finally {
        await context.close()
        await own.close()
      }
    }),
  )
}

/** Cloudflare Access signs people in at the old address, which has no use for the sheet. */
async function oldAddressWithoutTheSheet(
  browser,
  engine,
) {
  const site = await newSite()
  const { context, page } = await newPage(browser)
  try {
    await page.goto(site.origin)
    await settled(page)
    // The last of what the app fetches for later, and then whatever came with it.
    await until(() => Promise.resolve(site.state.requests.some(({ path }) => path === fileOf('TransactionModalReady'))))
    await page.waitForLoadState('networkidle')
    const fetched = await sheetPartsHere(page)
    check(
      engine,
      'the old address fetches nothing of the sheet that signs in again',
      fetched.length === 0,
      fetched.join(),
    )
  } finally {
    await context.close()
    await site.close()
  }
}

/** The same sheet over the saved copy, where nothing can be lost: the page may help itself once. */
async function signInAgainOverACopy(
  browser,
  engine,
) {
  const where = `${engine}, signing in again over a copy, without the sheet's file`
  const own = await startOwnSignIn()
  const { page, context, loads } = await newPage(browser, { reloads: true })
  try {
    // Never there, or the first page would have it, and WebKit does not ask again for a file it has.
    own.site.state.failing.set(fileOf('SignInAgainSheet'), 'page')
    await signInAs(own, page, ANA)
    await until(() =>
      page.evaluate(async () => (await indexedDB.databases()).some(({ name }) => /ledger|expense/i.test(name ?? ''))),
    )
    own.signIn.loseSessions()
    await page.goto(own.site.origin)
    check(where, 'the copy opens with its notice', await sees(page, ENDED), await onScreen(page))
    const from = loads.count
    await signInAgain(page).click()
    await until(() => Promise.resolve(loads.count === from + 1))
    await sees(page, ENDED)
    await signInAgain(page).click()
    check(
      where,
      'it says so after one reload, and the notice stays',
      (await sheetSaidSo(page)) && (await sees(page, ENDED)) && loads.count === from + 1,
      `${loads.count - from} loads; ${await onScreen(page)}`,
    )
    own.site.state.failing.clear()
    await signInAgain(page).click()
    check(where, 'and opens once it loads', await until(() => againSheet(page).isVisible()), await onScreen(page))
  } finally {
    await context.close()
    await own.close()
  }
}

/**
 * The logos are fetched once, ahead of time, and a failure then must not be the last word. Only a browser can tell: WebKit
 * does not ask again for a picture that failed when the same one is given its address again.
 */
async function logosThatFailedOnce(
  browser,
  engine,
) {
  const files = readdirSync(join(DIST, 'assets'))
    .filter((file) => /^(apple-logo|google-g)-/.test(file))
    .map((file) => `/assets/${file}`)
  await Promise.all(
    [503, 'cut', 'page'].map(async (how) => {
      const where = `${engine}, the sign-in logos after they failed (${how})`
      const own = await startOwnSignIn()
      const { page, context } = await signedIn(browser, own, ANA)
      const logos = againSheet(page).locator('[data-provider] img')
      const drawn = () => logos.evaluateAll((all) => all.filter((img) => img.naturalWidth > 0).length)
      try {
        own.site.state.requests.length = 0
        files.forEach((file) => own.site.state.failing.set(file, how))
        await page.goto(own.site.origin)
        await sees(page, rowOf(ANA))
        await startTyping(page)
        const form = page.getByRole('dialog')
        await form.locator('input[inputmode="decimal"]:visible').first().fill('12')
        own.signIn.loseSessions()
        await form.getByRole('button', { name: 'Add transaction' }).click()
        await signInAgain(page).click()
        await until(() => logos.evaluateAll((all) => all.length === 2 && all.every((img) => img.complete)))
        const asked = files.every((file) => own.site.state.requests.some(({ path }) => path === file))
        check(
          where,
          'they are missing while their files fail',
          asked && (await drawn()) === 0,
          `${await drawn()} drawn`,
        )
        await againSheet(page).getByRole('button', { name: 'Not now' }).click()
        await until(async () => !(await againSheet(page).isVisible()))
        own.site.state.failing.clear()
        await signInAgain(page).click()
        check(
          where,
          'and both are there the next time the sheet is opened',
          await until(async () => (await drawn()) === 2),
          `${await drawn()} drawn`,
        )
      } finally {
        await context.close()
        await own.close()
      }
    }),
  )
}

/**
 * Another tab was closed while it signed somebody in, so nothing opens for up to 10 seconds (`useAskWhenSignInLeft`). That
 * is a wait and not a failure: no message comes over it, and one about a file that is missing comes after it.
 */
async function signInLeftElsewhere(
  browser,
  engine,
) {
  await Promise.all(
    [true, false].map(async (isIn) => {
      const where = `${engine}, a sign-in left unfinished in another tab, ${isIn ? 'signed in' : 'signed out, without the screen'}`
      const own = await startOwnSignIn()
      const { page, context, loads } = await signedIn(browser, own, ANA)
      try {
        await page.goto(own.site.origin)
        await sees(page, rowOf(ANA))
        // The open app goes on to fetch the files of its other screens. On Linux, WebKit's network process can crash when
        // a page whose requests go through Playwright (`stayLocal`) is left with some on their way: the next load then
        // never comes, or comes twice.
        await quiet(own.site)
        if (!isIn) {
          own.signIn.loseSessions()
          own.site.state.failing.set(fileOf('SignInScreen'), 'page')
        }
        await page.evaluate((keep) => {
          // Nobody's copy: the sign-in screen is what there is to show.
          if (!keep) localStorage.setItem('keel:account', '')
          localStorage.setItem('keel:signing-in', `${Date.now()} ${localStorage.getItem('keel:account')}`)
        }, isIn)
        const from = loads.count + 1
        const began = Date.now()
        await page.goto(own.site.origin)
        let saidAt = null
        const done = await until(async () => {
          if ((await told(page)) !== null) saidAt ??= Date.now() - began
          return saidAt !== null || (await page.getByText(rowOf(ANA)).first().isVisible())
        }, 25_000)
        const took = Date.now() - began
        if (isIn) {
          check(
            where,
            'opens by itself after the wait, with no message over it',
            done && saidAt === null && took > 5_000 && loads.count === from,
            `${took} ms, said at ${saidAt}, ${loads.count - from} more loads; ${await onScreen(page)}`,
          )
          return
        }
        check(
          where,
          'says so, with a button',
          saidAt !== null && loads.count === from,
          `said at ${saidAt}, ${loads.count - from} more loads; ${await onScreen(page)}`,
        )
        own.site.state.failing.clear()
        await retryButton(page).click()
        check(where, 'and the screen comes when asked again', await sees(page, 'Sign in to Keel'), await onScreen(page))
      } finally {
        await context.close()
        await own.close()
      }
    }),
  )
}

/** A stylesheet of a browser extension, which the policy or its own server may refuse. The app is used without it. */
async function somebodyElsesStylesheet(
  browser,
  engine,
) {
  const other = createServer((req, res) => {
    if (req.url === '/never.css') return
    if (req.url === '/cut.css') return req.socket.destroy()
    res.writeHead(req.url === '/missing.css' ? 404 : 200, { 'content-type': 'text/css' }).end()
  })
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${other.address().port}`
  const tries = ['link', '@import'].flatMap((by) =>
    ['before', 'after'].flatMap((when) =>
      // With one that never answers in the head, WebKit reads no further in the page: there is no app to look at.
      ['fine', 'missing', 'cut', ...(engine === 'webkit' && when === 'before' ? [] : ['never'])].map((how) => ({
        by,
        when,
        how,
      })),
    ),
  )
  /** As soon as there is a head: later, the page can have been read to its end. */
  const add = ({ by, address }) => {
    const put = () => {
      const file = document.createElement(by === 'link' ? 'link' : 'style')
      if (by === 'link') Object.assign(file, { rel: 'stylesheet', href: address })
      else file.textContent = `@import url(${address});`
      document.head.append(file)
    }
    if (document.head) return put()
    new MutationObserver((_, watch) => {
      if (!document.head) return
      watch.disconnect()
      put()
    }).observe(document, { childList: true, subtree: true })
  }
  const one = async ({ by, when, how }) => {
    // The policy refuses a fine one. It is put aside for the others, which have to get as far as their server.
    const refused = how === 'fine'
    const where = `${engine}, a stylesheet that is not the app’s, by ${by}, ${refused ? 'refused' : how}, ${when} the start`
    const site = await newSite()
    site.state.expectRefused = () => refused
    const { context, page, loads } = await newPage(browser, { reloads: true, bypassCSP: !refused })
    const file = { by, address: `${origin}/${how}.css` }
    try {
      if (when === 'before') await context.addInitScript(add, file)
      await page.goto(site.origin, { waitUntil: 'commit' })
      const there = await opened(page)
      if (when === 'after') await page.evaluate(add, file)
      // Past the 15 seconds after which a start that is not over is told.
      await page.waitForFunction(() => performance.now() > 16_500)
      const usable = await startTyping(page).then(
        () => true,
        () => false,
      )
      check(
        where,
        'is no reason for a word, a reload or an app that cannot be used',
        there && usable && loads.count === 1 && !(await covered(page)),
        `usable: ${usable}, ${loads.count} loads; ${await onScreen(page)}`,
      )
    } finally {
      await context.close()
      await site.close()
    }
  }
  try {
    const queue = [...tries]
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) await one(next)
      }),
    )
  } finally {
    other.closeAllConnections()
    other.close()
  }
}

const SCENARIOS = [
  everyFile,
  reloadsOnce,
  lateStylesheet,
  pressedWhileComing,
  afterADeploy,
  updateMissingAFile,
  offlineOnAFirstVisit,
  filesThatNeverCome,
  unsavedEdits,
  typedAfterAPress,
  usedWhileReloading,
  updateAfterEdits,
  somebodyElsesScript,
  somebodyElsesStylesheet,
  twoBuildsInTurn,
  serverInTrouble,
  setupBox,
  dashboardChartOnAPhone,
  signInReturn,
  signInReturnRecovers,
  signInReturnAfterSomeoneElse,
  signInScreen,
  newLedgerScreen,
  settingsAccount,
  notSavedForm,
  sheetWithNothingToFetch,
  oldAddressWithoutTheSheet,
  signInAgainOverACopy,
  logosThatFailedOnce,
  signInLeftElsewhere,
]

if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`No build in ${DIST}: run \`npm run build\` first`)
  process.exit(1)
}

const tmp = mkdtempSync(join(tmpdir(), 'load-failures-'))
try {
  for (const engine of ENGINES) {
    console.log(engine)
    const browser = await { chromium, webkit }[engine].launch()
    try {
      for (const scenario of SCENARIOS) {
        if (ONLY.length > 0 && !ONLY.some((part) => scenario.name.toLowerCase().includes(part))) continue
        await scenario(browser, engine, tmp).catch((error) =>
          check(engine, `${scenario.name} runs to its end`, false, String(error).split('\n')[0]),
        )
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
