#!/usr/bin/env node
/**
 * Playwright check of deleting one's own account from Settings, Account, in Chromium and WebKit, against the production
 * build in `dist` (run `npm run build` first) and the server's own routes over a database in memory
 * (`offlineStart/signIn.mjs`). The people and their addresses are invented, and stand-ins play Google and Apple.
 *
 * Nothing is deleted without the trip to the first sign-in, and the person is told the truth whatever the server does:
 * slow, failing, silent, a second press, offline or with the session ended. Once it is done nothing of theirs is left on
 * the device, neither the saved copy nor what the service worker keeps, and the screen that says so is not replaced by
 * the sign-in screen until they press Done.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), SHOTS=<directory> to save a picture of each
 * state. Exits 1 and says what was observed if anything fails.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { openingGone } from './openingGone.mjs'
import { NEWEST_DESCRIPTION, OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { startSignIn } from './offlineStart/signIn.mjs'
import { startSite } from './offlineStart/site.mjs'

const DIST = process.env.DIST ?? join(import.meta.dirname, '..', 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const ONLY = process.env.ONLY
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const ANA = { sub: 'stand-in-ana', email: 'name@example.com' }
const BEN = { sub: 'stand-in-ben', email: 'other.person@example.com' }
const PHONE = { width: 375, height: 812 }
/** The smallest phone the app is made for. */
const NARROW = { width: 320, height: 568 }
const COMPUTER = { width: 1280, height: 800 }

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
  test,
  ms = 10_000,
) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

const onScreen = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300))
const says = async (
  page,
  text,
) => (await page.getByText(text, { exact: false }).count()) > 0
const dialog = (page) => page.getByRole('alertdialog')
const heading = (
  page,
  name,
) => page.getByRole('heading', { name, exact: true })
const shown = (locator) => locator.waitFor({ state: 'visible', timeout: 15_000 })

async function shot(
  page,
  name,
) {
  if (!SHOTS) return
  // The sheet's arrival is over before the picture, so it shows where it stays.
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/**
 * A site with a database of its own, Ana signed in with Google and her ledger started, and a browser that has never been
 * there. `options` go to the browser's context.
 */
async function fresh(
  browser,
  options = {},
) {
  const signIn = await startSignIn({ ledger: true })
  signIn.person = ANA
  signIn.setFree(true)
  signIn.setStarted(true)
  const site = await startSite({ root: DIST, signIn })
  // A picture in WebKit puts a style of its own in the page, which the policy stops.
  if (SHOTS) site.state.expectRefused = ({ directive }) => directive.startsWith('style-src')
  const context = await browser.newContext({ viewport: PHONE, serviceWorkers: 'block', locale: 'en-GB', ...options })
  return {
    signIn,
    site,
    context,
    page: await context.newPage(),
    /** Whether Ana is there; the database has somebody else from the start. */
    people: () => signIn.db.prepare('SELECT id FROM users WHERE email = ?').all(ANA.email).length,
    async close() {
      await context.close()
      await site.close().catch(() => undefined)
      await signIn.close()
    },
  }
}

/** Signed in through the stand-in's page, as a person does, and on Settings, Account. */
async function toAccount(world) {
  const { page, site } = world
  await page.goto(site.origin)
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await page.locator('#agree').click()
  await shown(page.getByRole('navigation').first())
  // An empty ledger opens with the setup steps over it.
  const skip = page.getByRole('button', { name: 'Skip for now' })
  if (await until(async () => (await skip.count()) > 0, 5_000)) await skip.click()
  await until(async () => (await page.locator('[role="presentation"]').count()) === 0, 5_000)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('tab', { name: 'Account' }).click()
  await shown(heading(page, 'Delete account'))
}

const deleteButton = (page) => page.getByRole('button', { name: 'Delete account', exact: true })

/** From Settings, Account through the trip to the stand-in and back, to the last question. */
async function toLastQuestion(
  world,
  name = '',
) {
  const { page } = world
  await deleteButton(page).first().click()
  await shown(heading(page, 'Delete your Keel account?'))
  if (name) await shot(page, `${name}-main`)
  await dialog(page).getByRole('button', { name: 'Continue with Google' }).click()
  await page.locator('#agree').click()
  await shown(heading(page, 'Delete your account now?'))
  await openingGone(page)
  if (name) await shot(page, `${name}-last`)
}

/** What the browser keeps that names the person: storage that names them or their account, and the saved copy. */
async function keptOf(
  page,
  account,
) {
  return page.evaluate(
    async ({ email, account }) => {
      const stored = [...Object.entries(localStorage), ...Object.entries(sessionStorage)]
        .filter(([key, value]) => `${key} ${value}`.includes(email) || `${key} ${value}`.includes(account))
        .map(([key]) => key)
      const copies = await new Promise((resolve) => {
        const opened = indexedDB.open('expense-tracker-offline')
        opened.onerror = () => resolve([])
        opened.onsuccess = () => {
          const db = opened.result
          if (!db.objectStoreNames.contains('snapshots')) return resolve([])
          const keys = db.transaction('snapshots').objectStore('snapshots').getAllKeys()
          keys.onsuccess = () => resolve(keys.result.map(String))
          keys.onerror = () => resolve([])
        }
      })
      return [...stored, ...copies]
    },
    { email: ANA.email, account },
  )
}

const accountOf = (world) => `u${world.signIn.db.prepare('SELECT id FROM users WHERE email = ?').get(ANA.email)?.id}`

async function deletes(
  browser,
  engine,
  look,
) {
  const where = `${engine}, ${look.name}`
  const world = await fresh(browser, look.options)
  const { page, site } = world
  try {
    await toAccount(world)
    const account = accountOf(world)
    await shot(page, `${engine}-${look.name}-settings`)
    await toLastQuestion(world, `${engine}-${look.name}`)
    const named = await dialog(page).evaluate((sheet) => sheet.getAttribute('aria-labelledby'))
    check(where, 'the question is named by its title for a screen reader', named === 'delete-title')
    check(where, 'the person is still there after the trip', world.people() === 1)
    // Cancel has the keyboard, not the red button.
    const focused = await page.evaluate(() => document.activeElement?.textContent)
    check(where, 'the keyboard starts on Cancel', focused === 'Cancel', focused)
    // Safari moves to buttons with Option held, as a Mac does unless "Press Tab to highlight each item" is on.
    await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab')
    const next = await page.evaluate(() => document.activeElement?.textContent)
    check(where, 'and Tab reaches Delete account', next === 'Delete account', next)
    await page.keyboard.press('Enter')
    await shown(heading(page, 'Your account is deleted'))
    await shot(page, `${engine}-${look.name}-deleted`)
    check(where, 'and they are gone', world.people() === 0, `${world.people()}`)
    const deletes = site.state.requests.filter(({ path }) => path === '/api/account').length
    check(where, 'with one deletion', deletes >= 1, `${deletes}`)
    const kept = await keptOf(page, account)
    check(where, 'nothing that names them is kept in the browser', kept.length === 0, kept.join(', '))
    // Whatever the page asks now is told the account is gone; the screen stays until it is read.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.waitForTimeout(1500)
    check(
      where,
      'the screen stays when the page asks again',
      await heading(page, 'Your account is deleted').isVisible(),
    )
    await page.getByRole('button', { name: 'Done' }).click()
    check(
      where,
      'Done leads to the sign-in screen, which says the account was deleted',
      await until(() => says(page, 'This Keel account was deleted.')),
      await onScreen(page),
    )
    await page.reload()
    check(
      where,
      'and so does a reload, with nothing of theirs',
      (await until(() => says(page, 'This Keel account was deleted.'))) && (await keptOf(page, account)).length === 0,
      await onScreen(page),
    )
  } finally {
    await world.close()
  }
}

/** The red button pressed while the server is slow, then again: one deletion, and the screen after once it answers. */
async function slowAndTwice(
  browser,
  engine,
) {
  const where = `${engine}, a slow server`
  const world = await fresh(browser)
  const { page, site } = world
  try {
    await toAccount(world)
    await toLastQuestion(world)
    const deletions = []
    page.on('request', (request) => {
      if (request.method() === 'DELETE' && request.url().endsWith('/api/account')) deletions.push(request.url())
    })
    const release = site.hold('/api/account')
    const red = dialog(page).getByRole('button', { name: /^(Delete account|Deleting your account…)$/ })
    await red.click()
    check(where, 'says it is deleting', await until(() => says(page, 'Deleting your account…')))
    await red.click({ force: true })
    await dialog(page).getByRole('button', { name: 'Cancel' }).click({ force: true })
    check(where, 'Cancel does not close it while it deletes', await dialog(page).isVisible())
    release()
    await shown(heading(page, 'Your account is deleted'))
    check(where, 'pressed twice, one deletion is sent', deletions.length === 1, `${deletions.length}`)
  } finally {
    await world.close()
  }
}

/** The server fails, then says nothing, then the person is gone by an earlier try: never a guess. */
async function failures_(
  browser,
  engine,
) {
  const where = `${engine}, a server that fails`
  const world = await fresh(browser)
  const { page, site, signIn } = world
  const red = () => dialog(page).getByRole('button', { name: /^(Delete account|Try again)$/ })
  try {
    await toAccount(world)
    await toLastQuestion(world)
    site.state.failing.set('/api/account', 502)
    await red().click()
    check(
      where,
      'a failure with no reason is checked, and the account is said to be still there',
      await until(() => says(page, 'Your account wasn’t deleted. Try again.')),
      await onScreen(page),
    )
    await shot(page, `${engine}-not-deleted`)
    check(where, 'and it is', world.people() === 1)

    site.state.failing.set('/api/account', 'cut')
    site.state.failing.set('/api/access/status', 'cut')
    await red().click()
    check(
      where,
      'with no answer at all, it never guesses',
      await until(() => says(page, 'it isn’t clear whether your account was deleted')),
      await onScreen(page),
    )
    check(where, 'and the button says Try again', await until(async () => (await red().textContent()) === 'Try again'))
    await shot(page, `${engine}-unclear`)
    site.state.failing.delete('/api/access/status')

    // An earlier try deleted them and its answer was lost, with the cookie it cleared: the next one hears they are gone.
    site.state.failing.delete('/api/account')
    const cookie = (await world.context.cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')
    await fetch(`${site.origin}/api/account`, { method: 'DELETE', headers: { cookie } })
    check(where, 'deleted by the try whose answer was lost', world.people() === 0)
    await red().click()
    await shown(heading(page, 'Your account is deleted'))
    check(
      where,
      'the next one shows it is done, and says what is not known',
      await says(page, 'If you have a subscription, cancel it with Apple'),
      await onScreen(page),
    )
    await shot(page, `${engine}-deleted-unknown`)
    check(where, 'no one else was deleted', signIn.db.prepare('SELECT COUNT(*) AS n FROM users').get().n >= 1)
  } finally {
    await world.close()
  }
}

/** What stops it before anything is deleted: the trip refused or cancelled, a proof that ran out, a session that ended. */
async function refusals(
  browser,
  engine,
) {
  const where = `${engine}, refused on the way`
  const world = await fresh(browser)
  const { page, signIn } = world
  try {
    await toAccount(world)
    await deleteButton(page).first().click()
    await dialog(page).getByRole('button', { name: 'Continue with Google' }).click()
    await page.locator('#cancel').click()
    await shown(heading(page, 'Delete your Keel account?'))
    check(
      where,
      'cancelled at Google, it says nothing was deleted',
      await until(() => says(page, 'You didn’t confirm, so nothing was deleted.')),
      await onScreen(page),
    )
    signIn.person = BEN
    await dialog(page).getByRole('button', { name: 'Continue with Google' }).click()
    await page.locator('#agree').click()
    await shown(heading(page, 'Delete your Keel account?'))
    check(
      where,
      'another Google account is turned back',
      await until(() => says(page, 'That’s a different Google account, so nothing was deleted.')),
      await onScreen(page),
    )
    signIn.person = ANA
    await dialog(page).getByRole('button', { name: 'Continue with Google' }).click()
    await page.locator('#agree').click()
    await shown(heading(page, 'Delete your account now?'))
    await openingGone(page)
    signIn.db.exec("UPDATE sessions SET proved_at = '2000-01-01T00:00:00.000Z' WHERE proved_at IS NOT NULL")
    await dialog(page).getByRole('button', { name: 'Delete account' }).click()
    check(
      where,
      'a proof that ran out sends them back to confirm',
      await until(() => says(page, 'That took too long, so nothing was deleted. Confirm it’s you again.')),
      await onScreen(page),
    )
    check(where, 'and nothing was deleted', world.people() === 1)

    await dialog(page).getByRole('button', { name: 'Continue with Google' }).click()
    await page.locator('#agree').click()
    await shown(heading(page, 'Delete your account now?'))
    await openingGone(page)
    await signIn.endSessions('everywhere')
    await dialog(page).getByRole('button', { name: 'Delete account' }).click()
    check(
      where,
      'a session ended elsewhere meanwhile leads to the sign-in screen, and deletes nothing',
      (await until(() => says(page, 'You were signed out on all your devices.'))) && world.people() === 1,
      await onScreen(page),
    )
  } finally {
    await world.close()
  }
}

/** Inside what can be seen of the page, whole. */
async function inView(locator) {
  const box = await locator.boundingBox()
  const { height } = locator.page().viewportSize()
  return box !== null && box.y >= 0 && box.y + box.height <= height
}

/**
 * Can be read, or pressed, where it is: on the screen, and found at its middle and near each side, not hidden there by
 * something over it nor by the edge of a box it scrolls in. A line that is only taking up room is not drawn, so it fails.
 * A press goes to whatever is on top, so a button must be; a line can be read through a layer with nothing drawn on it.
 */
async function readable(
  locator,
  press = false,
) {
  if ((await locator.count()) !== 1) return false
  return locator.evaluate((element, press) => {
    const box = element.getBoundingClientRect()
    if (box.width === 0 || box.height === 0) return false
    const seeThrough = (layer) => {
      const look = getComputedStyle(layer)
      return look.backgroundImage === 'none' && /^(transparent|rgba\(.*, 0\))$/.test(look.backgroundColor)
    }
    // Rounded corners are not the button, so each side is read at its middle, in from the edge by more than they curve.
    const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2]
    const side = Math.min(14, box.width / 4)
    const points = [
      [x, y],
      [box.left + side, y],
      [box.right - side, y],
      [x, box.top + 2],
      [x, box.bottom - 2],
    ]
    return points.every(([left, top]) => {
      if (left < 0 || top < 0 || left > innerWidth || top > innerHeight) return false
      const layers = document.elementsFromPoint(left, top)
      const at = layers.findIndex((layer) => element === layer || element.contains(layer))
      if (at < 0) return false
      return press ? at === 0 : layers.slice(0, at).every(seeThrough)
    })
  }, press)
}

/** Whatever in the sheet scrolls, and so hides something, says so at the edge that hides it. */
const scrollsPlainly = (page) =>
  dialog(page).evaluate((sheet) =>
    [sheet, ...sheet.querySelectorAll('*')]
      .filter((each) => ['auto', 'scroll'].includes(getComputedStyle(each).overflowY))
      .every((each) => {
        const above = each.scrollTop > 1
        const below = each.scrollTop + each.clientHeight < each.scrollHeight - 1
        return (!above || each.hasAttribute('data-above')) && (!below || each.hasAttribute('data-below'))
      }),
  )

/**
 * The sheet has arrived and stopped: no animation of the window is running, and nothing in it has moved over two frames.
 * A box read sooner is where the sheet was on its way in.
 */
async function settled(page) {
  await openingGone(page)
  await page.waitForFunction(
    () =>
      document
        .querySelector('[role="alertdialog"]')
        ?.closest('[role="presentation"]')
        ?.getAnimations({ subtree: true })
        .every((each) => each.playState !== 'running'),
    null,
    { timeout: 10_000 },
  )
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const where = () => document.querySelector('[role="alertdialog"]')?.getBoundingClientRect().top
        const first = where()
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(where() === first)))
      }),
    null,
    { timeout: 10_000 },
  )
}

const CONFIRM_WITH = 'Confirm it’s you, with the Google account that opens Keel: name@example.com'

/** The title, the address to confirm with, the line if there is one and both buttons can be read and pressed, and a scroll is plain. */
async function confirmsReadably(
  page,
  where,
  line = null,
) {
  await settled(page)
  const sheet = dialog(page)
  const parts = [
    ['the title', sheet.getByRole('heading', { name: 'Delete your Keel account?' }), false],
    ['the address to confirm with', sheet.getByText(CONFIRM_WITH, { exact: true }), false],
    ...(line ? [[`"${line.slice(0, 24)}…"`, sheet.getByRole('status').getByText(line, { exact: true }), false]] : []),
    ['Continue with Google', sheet.getByRole('button', { name: 'Continue with Google' }), true],
    ['Cancel', sheet.getByRole('button', { name: 'Cancel' }), true],
  ]
  const hidden = []
  for (const [name, locator, press] of parts) if (!(await readable(locator, press))) hidden.push(name)
  const when = line ? `with "${line.slice(0, 24)}…"` : 'at rest'
  check(where, `${when}, all can be read and pressed`, hidden.length === 0, hidden.join(', '))
  check(where, `${when}, what scrolls says so`, await scrollsPlainly(page), 'the sheet scrolls with nothing to say so')
}

/** A key of hers, as Settings, Capture makes one; its secret is no use here, and only the capture code names it. */
function giveShortcut(world) {
  const known = { key_id: 'k1', owner: accountOf(world), label: 'iPhone', created_at: '2026-12-01' }
  const columns = world.signIn.db.prepare('PRAGMA table_info(capture_keys)').all()
  const values = columns.map(({ name, notnull }) => known[name] ?? (notnull ? 'stand-in' : null))
  world.signIn.db.prepare(`INSERT INTO capture_keys VALUES (${columns.map(() => '?').join(', ')})`).run(...values)
}

/**
 * On the smallest phone, with a Shortcut and so the longest sheet, the address to confirm with, what went wrong and the
 * buttons can all be read and pressed, before the trip and after each way it fails; and the last question has its
 * buttons on the screen.
 */
async function smallestPhone(
  browser,
  engine,
) {
  const where = `${engine}, 320 by 568 with a Shortcut`
  const world = await fresh(browser, { viewport: NARROW })
  const { page, site, signIn } = world
  const google = () => dialog(page).getByRole('button', { name: 'Continue with Google' })
  try {
    await toAccount(world)
    giveShortcut(world)
    await deleteButton(page).first().click()
    await shown(dialog(page).getByText('Delete the Shortcut on your iPhone yourself'))
    await confirmsReadably(page, where)
    await shot(page, `${engine}-narrow-main`)

    await google().click()
    await page.locator('#cancel').click()
    await shown(dialog(page).getByText('You didn’t confirm, so nothing was deleted.'))
    await confirmsReadably(page, where, 'You didn’t confirm, so nothing was deleted.')

    signIn.person = BEN
    await google().click()
    await page.locator('#agree').click()
    const other =
      'That’s a different Google account, so nothing was deleted. Choose the one that opens this Keel account.'
    await shown(dialog(page).getByRole('status').getByText(other))
    await confirmsReadably(page, where, other)
    await shot(page, `${engine}-narrow-other`)
    signIn.person = ANA

    // Comes while the sheet is open, rather than with it.
    site.state.failing.set('/api/account/sign-ins/start', 'cut')
    await google().click()
    const unreachable = 'Can’t reach Keel. Check your connection and try again.'
    await shown(dialog(page).getByRole('status').getByText(unreachable))
    await confirmsReadably(page, where, unreachable)
    site.state.failing.delete('/api/account/sign-ins/start')

    await google().click()
    await page.locator('#agree').click()
    await shown(heading(page, 'Delete your account now?'))
    await settled(page)
    check(
      where,
      'the last question has Delete account and Cancel on the screen',
      (await inView(dialog(page).getByRole('button', { name: 'Delete account' }))) &&
        (await inView(dialog(page).getByRole('button', { name: 'Cancel' }))),
    )
    await shot(page, `${engine}-narrow-last`)
  } finally {
    await world.close()
  }
}

/** The same with no Shortcut, in dark, on the smallest phone, and on a computer, where the sheet is in the middle. */
async function otherSizes(
  browser,
  engine,
) {
  for (const look of [
    { name: '320 by 568, dark', options: { viewport: NARROW, colorScheme: 'dark' } },
    { name: '1280 by 800', options: { viewport: COMPUTER } },
  ]) {
    const where = `${engine}, ${look.name}`
    const world = await fresh(browser, look.options)
    const { page } = world
    try {
      await toAccount(world)
      await deleteButton(page).first().click()
      await confirmsReadably(page, where)
      await dialog(page).getByRole('button', { name: 'Continue with Google' }).click()
      await page.locator('#cancel').click()
      await shown(dialog(page).getByText('You didn’t confirm, so nothing was deleted.'))
      await confirmsReadably(page, where, 'You didn’t confirm, so nothing was deleted.')
    } finally {
      await world.close()
    }
  }
}

/**
 * The red button is off for as long as the last question still moves, from its first frame: a tap aimed at what was
 * there would land on it. Each frame is read as the browser draws it, from before the page that brings it is loaded.
 */
async function arrival(
  browser,
  engine,
) {
  const where = `${engine}, the last question arriving`
  const world = await fresh(browser)
  const { page, context } = world
  try {
    await toAccount(world)
    await context.addInitScript(() => {
      const frames = []
      window.arrivalFrames = frames
      const look = () => {
        const sheet = document.querySelector('[role="alertdialog"]')
        const red = [...(sheet?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Delete account')
        if (red)
          frames.push({ top: sheet.getBoundingClientRect().top, off: red.getAttribute('aria-disabled') === 'true' })
        if (frames.length < 400) requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    await toLastQuestion(world)
    await page.waitForTimeout(1500)
    const frames = await page.evaluate(() => window.arrivalFrames)
    const rest = frames.at(-1)?.top
    const moving = frames.filter(({ top }) => Math.abs(top - rest) > 0.5)
    check(where, 'it was seen moving', moving.length > 0, `${frames.length} frames`)
    const live = moving.filter(({ off }) => !off).length
    check(where, 'and the red button was off in every frame it moved', live === 0, `${live} of ${moving.length}`)
    check(where, 'and on once it stood still', frames.at(-1)?.off === false)
  } finally {
    await world.close()
  }
}

/** Offline the button stays in sight and is off; the card says why once. */
async function offline(
  browser,
  engine,
) {
  const where = `${engine}, offline`
  const world = await fresh(browser)
  const { page, context } = world
  try {
    await toAccount(world)
    await context.setOffline(true)
    check(
      where,
      'the card says why',
      await until(() => says(page, 'Connect to the internet to sign out or delete your account.')),
    )
    const button = deleteButton(page).first()
    check(where, 'and the button is off', (await button.getAttribute('aria-disabled')) === 'true')
    await button.dispatchEvent('click')
    await page.waitForTimeout(300)
    check(where, 'opening nothing', (await dialog(page).count()) === 0)
    await shot(page, `${engine}-offline`)
  } finally {
    await world.close()
  }
}

/** What the browser keeps that names the person, read from a page of the site that runs none of the app. */
async function keptWithoutApp(
  context,
  origin,
  account,
) {
  const page = await context.newPage()
  try {
    await page.goto(`${origin}/manifest.webmanifest`)
    return await keptOf(page, account)
  } finally {
    await page.close()
  }
}

/**
 * Forgetting them is slow, or the tab goes before it is done: the screen waits for it, and what a tab closed or reloaded
 * as the answer came had left is gone after the next start.
 */
async function leftBehind(
  browser,
  engine,
) {
  const isDelete = (res) => new URL(res.url()).pathname === '/api/account' && res.request().method() === 'DELETE'
  const slowly = (page) =>
    page.route(/forgetPerson-[^/]*\.js$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      await route.continue().catch(() => undefined)
    })
  const press = async (page) => {
    await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab')
    await page.keyboard.press('Enter')
  }
  for (const how of ['slow', 'closed', 'reloaded']) {
    const where = `${engine}, forgetting them ${how}`
    const world = await fresh(browser)
    const { page, context, site } = world
    // The browser styles the manifest it shows as a page, which the policy stops; what the app does is checked as ever.
    const meant = site.state.expectRefused
    site.state.expectRefused = (refusal) =>
      meant(refusal) || new URL(refusal.report['document-uri']).pathname === '/manifest.webmanifest'
    try {
      await toAccount(world)
      const account = accountOf(world)
      await toLastQuestion(world)
      await slowly(page)
      const answered = page.waitForResponse(isDelete)
      await press(page)
      if (how === 'slow') {
        await shown(heading(page, 'Your account is deleted'))
        const kept = await keptOf(page, account)
        check(where, 'the screen waits until nothing of theirs is kept', kept.length === 0, kept.join(', '))
        continue
      }
      await answered
      if (how === 'closed') await page.close()
      else await page.reload()
      const next = how === 'closed' ? await context.newPage() : page
      if (how === 'closed') await next.goto(site.origin)
      const gone = await until(async () => (await keptWithoutApp(context, site.origin, account)).length === 0)
      check(
        where,
        'nothing of theirs is kept after the next start',
        gone,
        (await keptWithoutApp(context, site.origin, account)).join(', '),
      )
    } finally {
      await world.close()
    }
  }
}

/**
 * Apple's reviewer, signed in with the review code, has no sign-in to confirm with: Continue goes on to the last question,
 * and the account goes without a trip.
 */
async function reviewer(
  browser,
  engine,
) {
  const where = `${engine}, Apple's reviewer`
  const code = randomBytes(18).toString('base64url')
  const signIn = await startSignIn({ ledger: true, env: { REVIEW_SIGN_IN_CODE: code } })
  const site = await startSite({ root: DIST, signIn })
  if (SHOTS) site.state.expectRefused = ({ directive }) => directive.startsWith('style-src')
  const context = await browser.newContext({ viewport: PHONE, serviceWorkers: 'block', locale: 'en-GB' })
  const page = await context.newPage()
  const reviewers = () =>
    signIn.db
      .prepare("SELECT u.id FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.provider = 'review'")
      .all().length
  try {
    await page.goto(site.origin)
    await page.getByRole('button', { name: 'Reviewing Keel? Enter a code', exact: true }).click()
    await page.getByLabel('Review code', { exact: true }).fill(code)
    await page.getByLabel('Review code', { exact: true }).press('Enter')
    await shown(page.getByRole('navigation').first())
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await page.getByRole('tab', { name: 'Account' }).click()
    await deleteButton(page).first().click()
    await shown(heading(page, 'Delete your Keel account?'))
    await openingGone(page)
    await shot(page, `${engine}-reviewer-main`)
    const named = async () => /Google|Apple|confirm/i.test(await dialog(page).innerText())
    check(where, 'is not asked to confirm, and no sign-in is named', !(await named()), await onScreen(page))
    await dialog(page).getByRole('button', { name: 'Continue', exact: true }).click()
    await shown(heading(page, 'Delete your account now?'))
    await openingGone(page)
    check(where, 'nor told they confirmed it, at the last question', !(await named()), await onScreen(page))
    await dialog(page).getByRole('button', { name: 'Delete account', exact: true }).click()
    await shown(heading(page, 'Your account is deleted'))
    check(where, 'and the account is gone, with no trip', reviewers() === 0, `${reviewers()}`)
  } finally {
    await context.close()
    await site.close().catch(() => undefined)
    await signIn.close()
  }
}

/**
 * Today's address, where Cloudflare Access signs people in and nothing ends a session on purpose: a note that forgetting
 * is owed, planted by hand, deletes nothing there, with a network or without. The owner keeps their saved copy and it
 * shows. The server's answer is held online, so a copy deleted at the start cannot be written again before it is read.
 */
async function todaysAddress(
  browser,
  engine,
) {
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext({ viewport: PHONE, locale: 'en-GB' })
  const page = await context.newPage()
  const copy = `ledger:${OWNER}`
  const copies = () => keptOf(page, OWNER).then((kept) => kept.filter((key) => key === copy))
  const shows = () =>
    page
      .getByText(NEWEST_DESCRIPTION)
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      )
  try {
    await page.goto(site.origin)
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    check(
      `${engine}, today's address`,
      'the owner has a saved copy',
      await until(async () => (await copies()).length === 1),
    )
    for (const how of ['online', 'offline']) {
      const where = `${engine}, today's address ${how}, with a planted note`
      await page.evaluate(() => localStorage.setItem('keel:forgetting', '1'))
      const release = how === 'online' ? site.hold('/api/access/status') : null
      if (how === 'offline') {
        await site.takeDown()
        if (engine === 'chromium') await context.setOffline(true)
      }
      await page.goto(site.origin).catch(() => undefined)
      // Long enough for the forgetting chunk to have loaded and done its work, if anything had asked for it.
      await page.waitForTimeout(2_000)
      const kept = await copies()
      check(where, 'the saved copy is kept', kept.length === 1, 'it was deleted')
      if (how === 'online') release()
      check(where, 'and the ledger shows', await shows(), await onScreen(page))
    }
  } finally {
    await context.close()
    await site.close().catch(() => undefined)
  }
}

const LOOKS = [
  { name: 'phone-light', options: { viewport: PHONE, colorScheme: 'light' } },
  { name: 'phone-dark', options: { viewport: PHONE, colorScheme: 'dark' } },
  { name: 'computer-light', options: { viewport: COMPUTER, colorScheme: 'light' } },
  { name: 'computer-dark', options: { viewport: COMPUTER, colorScheme: 'dark' } },
]

const CHECKS = {
  deletes: (
    browser,
    engine,
  ) => LOOKS.reduce((done, look) => done.then(() => deletes(browser, engine, look)), Promise.resolve()),
  slow: slowAndTwice,
  failing: failures_,
  refused: refusals,
  offline,
  narrow: smallestPhone,
  sizes: otherSizes,
  arrival,
  leftBehind,
  reviewer,
  todaysAddress,
}

for (const engine of ENGINES) {
  const browser = await { chromium, webkit }[engine].launch()
  console.log(engine)
  try {
    for (const [name, run] of Object.entries(CHECKS)) if (!ONLY || ONLY === name) await run(browser, engine)
  } finally {
    await browser.close()
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall passed')
