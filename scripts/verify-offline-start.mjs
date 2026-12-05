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
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`).
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { NEWEST_DESCRIPTION, OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { buildPreviousSite } from './offlineStart/previousWorker.mjs'
import { startLogin, startSite } from './offlineStart/site.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = process.env.DIST ?? join(ROOT, 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }

const failures = []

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
) {
  try {
    const response = await page.goto(`${origin}${path}`, { timeout: 10_000 })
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

const opens = (r) => r.ok && r.status === 200 && r.fromWorker === true && r.title === 'Expenses' && r.rendered > 0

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

async function opensOffline(
  where,
  page,
  origin,
  paths,
) {
  const failed = []
  page.on('requestfailed', (request) => failed.push(new URL(request.url()).pathname))
  for (const path of paths) {
    const result = await visit(page, origin, path)
    check(where, `offline, ${path} opens the app from the worker`, opens(result), JSON.stringify(result))
  }
  check(
    where,
    'offline, no script or style of the app failed to load',
    !failed.some((path) => path.startsWith('/assets/')),
    failed.join(', '),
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

/** The API the app reads, answered as a signed-in person with a small ledger. */
function serveApi(site) {
  const dataset = demoDataset()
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
    check(
      where,
      'and nothing can be added',
      (await page.getByRole('button', { name: 'Add transaction' }).count()) === 0,
    )

    await comeBack(site, context, engine)
    await page.reload()
    check(
      where,
      'back online, the data is live again and editable',
      (await shown(NEWEST_DESCRIPTION)) && (await page.getByRole('button', { name: 'Add transaction' }).count()) > 0,
    )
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
      online.ok && online.status === 200 && online.title === 'Expenses',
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
    check(where, 'with a session the app opens', (await page.title()) === 'Expenses', await page.title())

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
    await page.waitForURL(`${site.origin}/`, { timeout: 10_000 }).catch(() => undefined)
    await page
      .locator('#root > *')
      .first()
      .waitFor({ timeout: 5_000 })
      .catch(() => undefined)
    check(
      where,
      'signing in brings the person back to the app',
      page.url() === `${site.origin}/` && (await page.title()) === 'Expenses',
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

if (!existsSync(join(DIST, 'sw.js'))) {
  console.error(`${join(DIST, 'sw.js')} does not exist: run \`npm run build\` first`)
  process.exit(1)
}

const tmp = mkdtempSync(join(tmpdir(), 'offline-start-'))
try {
  for (const engine of ENGINES) {
    console.log(engine)
    const browser = await LAUNCH[engine].launch()
    try {
      await firstVisitThenNoNetwork(browser, engine)
      await savedCopyWithNoNetwork(browser, engine)
      await olderCopyWithNoNetwork(browser, engine)
      await updateFromDeployed(browser, engine, tmp)
      await updateBeforeRegistration(browser, engine, tmp)
      await updateThatCannotInstall(browser, engine, tmp)
      await behindAccess(browser, engine)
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
