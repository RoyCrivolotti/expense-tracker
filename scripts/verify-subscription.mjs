#!/usr/bin/env node
/**
 * Playwright check of what the subscription's card and line say, in Chromium and WebKit, against the production build in
 * `dist` (run `npm run build` first) and the server's own status route over a database in memory
 * (`offlineStart/signIn.mjs`). Each state is made the way the server stores it, a free month's start or an Apple
 * subscription's row, counted from now, so no check depends on today's date. The people and rows are invented.
 *
 * At the old address, behind a stand-in for Cloudflare Access, nothing of it is drawn on any tab. On a host of the app's
 * own sign-in, the Dashboard says why in a card and every other tab in one line; nothing sticks out at 320 px with large
 * text; in the iPhone app (a stand-in for its channel) Subscribe opens the plans; in a browser "I've subscribed" says
 * what it found.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), ONLY=<parts of scenario names>,
 * SHOTS=<directory> to save a picture of each state. Exits 1 and says what was observed if anything fails.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { openingGone } from './openingGone.mjs'
import { demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { startSignIn } from './offlineStart/signIn.mjs'
import { startLogin, startSite } from './offlineStart/site.mjs'

const DIST = process.env.DIST ?? join(import.meta.dirname, '..', 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const ONLY = (process.env.ONLY ?? '').toLowerCase().split(',').filter(Boolean)
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const ANA = { sub: 'stand-in-ana', email: 'name@example.com' }
const OWNER = 'owner@example.com'
const PHONE = { width: 375, height: 812 }
const NARROW = { width: 320, height: 568 }
const LARGE_PHONE = { width: 430, height: 932 }
const COMPUTER = { width: 1280, height: 800 }
const DAY = 24 * 60 * 60 * 1000
const LAUNCH = { chromium, webkit }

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

const iso = (ms) => new Date(ms).toISOString()
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
const says = async (
  page,
  words,
) => (await page.getByText(words, { exact: false }).count()) > 0

async function shot(
  page,
  name,
) {
  if (!SHOTS) return
  // What folds in is in its place, and the header's mark has finished its opening, before the picture.
  await page.waitForTimeout(1600)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** Anything any of the subscription's words would say, on any tab. */
const ANY_WORD =
  /free month|your subscription|have a subscription|read-only|can’t check|keeps your ledger|couldn’t take/i

/** How each state is stored: the person's row and their Apple subscriptions, counted from `now`. */
const STATES = {
  quiet: { began: -5 * DAY },
  'last-week': { began: -26 * DAY },
  'month-over': { began: -40 * DAY },
  'near-removal': { began: -100 * DAY },
  'removal-passed': { began: -140 * DAY },
  never: { began: null },
  ended: { began: null, row: { status: 2, expires: -10 * DAY } },
  refunded: { began: null, row: { status: 5, expires: 20 * DAY, revoked: -3 * DAY } },
  grace: { began: null, row: { status: 4, expires: -6 * DAY, grace: 10 * DAY, renew: 1 } },
  'payment-failed': { began: null, row: { status: 3, expires: -20 * DAY, renew: 1 } },
  paying: { began: null, row: { status: 1, expires: 20 * DAY, renew: 1 } },
  'paying-yearly': { began: null, row: { status: 1, expires: 300 * DAY, renew: 1, product: 'keel.yearly' } },
  cancelled: { began: null, row: { status: 1, expires: 12 * DAY, renew: 0 } },
}

/** A host of the app's own sign-in, Ana signed in with a ledger of the demo rows and nothing that lets her write yet. */
async function ownHost(
  browser,
  { viewport = PHONE, colorScheme = 'light', inApp = false, fontScale = 1, removal = true } = {},
) {
  // The daily removal switched on, unless a check says otherwise: only then are removal days named.
  const signIn = await startSignIn({
    env: {
      APPLE_PRODUCT_IDS: 'keel.monthly,keel.yearly',
      APPLE_PRODUCT_PLANS: 'keel.monthly=monthly,keel.yearly=yearly',
      ...(removal ? { REMOVE_UNENTITLED: '1' } : {}),
    },
  })
  signIn.setStarted(true)
  const site = await startSite({ root: DIST, signIn })
  // A picture in WebKit puts a style of its own in the page, which the policy stops.
  if (SHOTS) site.state.expectRefused = ({ directive }) => directive.startsWith('style-src')
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext({ viewport, colorScheme, serviceWorkers: 'block', locale: 'en-GB' })
  if (fontScale !== 1)
    await context.addInitScript((scale) => {
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = `${scale * 100}%`
      })
    }, fontScale)
  if (inApp)
    await context.addInitScript(() => {
      // The iPhone app's channel, as far as these screens ask it: the plans open, and are closed again unless a check
      // says what they come to (`storeSays`).
      window.opsAsked = []
      const keel = {
        postMessage: async ({ op }) => {
          window.opsAsked.push(op)
          if (op === 'hello') return { ok: true, version: 1 }
          if (op === 'openStore') return window.storeSays ?? { ok: true, outcome: 'cancelled' }
          if (op === 'unfinished') return { ok: true, transactions: [] }
          return { ok: true }
        },
      }
      window.webkit = { messageHandlers: { keel } }
    })
  const cookie = await signIn.sessionFor(ANA)
  await context.addCookies([{ ...cookie, url: site.origin }])
  const id = signIn.db.prepare('SELECT id FROM users WHERE email = ?').get(ANA.email).id
  return {
    site,
    page: await context.newPage(),
    /** Stores `state` as the server would, from now. */
    set(state) {
      const { began, row } = STATES[state]
      const now = Date.now()
      signIn.db
        .prepare('UPDATE users SET free_reason = NULL, free_month_began_at = ?, not_entitled_since = NULL WHERE id = ?')
        .run(began === null ? null : iso(now + began), id)
      signIn.db.prepare('DELETE FROM apple_subscriptions').run()
      if (!row) return
      signIn.db
        .prepare(
          `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
             grace_expires_at, auto_renew, in_intro_offer, revoked_at, apple_signed_at, checked_at, bound_at)
           VALUES ('2000000000000001', ?, 'Production', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        )
        .run(
          id,
          row.product ?? 'keel.monthly',
          row.status,
          iso(now + row.expires),
          row.grace ? iso(now + row.grace) : null,
          row.renew ?? 0,
          row.revoked ? iso(now + row.revoked) : null,
          iso(now),
          iso(now),
          iso(now),
        )
    },
    /** Free access, Keel's own. */
    free() {
      signIn.db.prepare("UPDATE users SET free_reason = 'stand-in' WHERE id = ?").run(id)
    },
    /** The server cannot read the entitlement: its table is gone until `back`. */
    unreadable() {
      signIn.db.exec('ALTER TABLE apple_subscriptions RENAME TO apple_subscriptions_away')
      return () => signIn.db.exec('ALTER TABLE apple_subscriptions_away RENAME TO apple_subscriptions')
    },
    async open() {
      await this.page.goto(site.origin)
      await openingGone(this.page)
      await this.page.getByRole('navigation').first().waitFor({ timeout: 15_000 })
    },
    async close() {
      await context.close()
      await site.close().catch(() => undefined)
      await signIn.close()
    },
  }
}

const tab = (
  page,
  name,
) => page.getByRole('navigation').first().getByRole('button', { name, exact: true }).click()

/** What each state's card is titled and its line says, in a browser. Null: nothing. */
const EXPECTED = {
  quiet: [null, null],
  paying: [null, null],
  'last-week': [/^Your free month ends on \d{1,2} [A-Z][a-z]+ \d{4}$/, null],
  grace: ['Apple couldn’t take your payment', null],
  'month-over': [/^Your free month ended on \d{1,2} [A-Z][a-z]+ \d{4}$/, 'Your free month is over.'],
  'near-removal': [
    /^Keel keeps your ledger until the \d{1,2}(st|nd|rd|th) of [A-Z][a-z]+ \d{4}$/,
    'Your free month is over.',
  ],
  'removal-passed': ['Your data can be deleted any day now', 'Your free month is over.'],
  never: ['You don’t have a subscription', 'You don’t have a subscription.'],
  ended: [/^Your subscription ended on \d{1,2} [A-Z][a-z]+ \d{4}$/, 'Your subscription has ended.'],
  refunded: [/^Apple refunded your subscription on \d{1,2} [A-Z][a-z]+ \d{4}$/, 'Apple refunded your subscription.'],
  'payment-failed': ['Keel is read-only because Apple couldn’t take your payment', 'Apple couldn’t take your payment.'],
}

const cardTitle = async (page) => {
  const regions = page.getByRole('main').getByRole('region')
  for (const region of await regions.all()) {
    const heading = await region
      .getByRole('heading')
      .first()
      .textContent()
      .catch(() => null)
    if (heading) return heading.trim()
  }
  return null
}
const matches = (
  found,
  wanted,
) => (wanted === null ? found === null : typeof wanted === 'string' ? found === wanted : wanted.test(found ?? ''))

/** Every state, on the Dashboard and on Transactions. */
async function everyState(
  browser,
  engine,
) {
  const world = await ownHost(browser)
  const { page } = world
  try {
    for (const [state, [card, line]] of Object.entries(EXPECTED)) {
      const where = `${engine}, ${state}`
      world.set(state)
      await world.open()
      check(
        where,
        'the Dashboard’s card',
        await until(async () => matches(await cardTitle(page), card), 8_000),
        await cardTitle(page),
      )
      await shot(page, `${engine}-${state}-dashboard`)
      await tab(page, 'Transactions')
      const said = async () => (line === null ? !ANY_WORD.test(await text(page)) : says(page, line))
      check(where, 'the line on Transactions', await until(said, 8_000), (await text(page)).slice(0, 200))
      if (line) await shot(page, `${engine}-${state}-transactions`)
    }
    const back = world.unreadable()
    await world.open()
    check(
      `${engine}, can’t check`,
      'a status without the entitlement is never shown as no subscription',
      await until(async () => (await cardTitle(page)) === 'Keel can’t check your subscription right now', 8_000),
      await cardTitle(page),
    )
    await shot(page, `${engine}-cant-check-dashboard`)
    back()
    world.set('month-over')
    await page.getByRole('button', { name: 'Try again' }).click()
    check(
      `${engine}, can’t check`,
      'Try again asks the server, and the card says why once it can',
      await until(async () => /^Your free month ended/.test((await cardTitle(page)) ?? ''), 8_000),
      await cardTitle(page),
    )
  } finally {
    await world.close()
  }
}

/** With the daily removal switched off, no card names a removal day or threatens a deletion. */
async function removalOff(
  browser,
  engine,
) {
  const world = await ownHost(browser, { removal: false })
  const { page } = world
  try {
    for (const state of ['month-over', 'near-removal', 'removal-passed', 'payment-failed']) {
      const where = `${engine}, removal off, ${state}`
      world.set(state)
      await world.open()
      await until(async () => (await cardTitle(page)) !== null)
      const said = await text(page)
      check(
        where,
        'names no removal day and no deletion',
        !/keeps your ledger|kept your ledger|deleted/i.test(said),
        said.slice(0, 300),
      )
      check(where, 'and offers no Export for it', (await page.getByRole('button', { name: 'Export' }).count()) === 0)
      if (state === 'month-over') await shot(page, `${engine}-removal-off-month-over`)
    }
  } finally {
    await world.close()
  }
}

/** In a browser [I've subscribed] says what it found, and lets the app write once there is something. */
async function subscribedInBrowser(
  browser,
  engine,
) {
  const where = `${engine}, a browser`
  const world = await ownHost(browser)
  const { page } = world
  try {
    world.set('month-over')
    await world.open()
    await page.getByRole('button', { name: 'I’ve subscribed' }).click()
    check(
      where,
      'nothing found yet says so',
      await until(() => says(page, 'No subscription found for this account yet.')),
    )
    await shot(page, `${engine}-nothing-found`)
    await tab(page, 'Transactions')
    await page.getByRole('button', { name: 'Subscribe', exact: true }).click()
    const sheet = page.getByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
    check(where, 'Subscribe on the line opens the sheet that says where to buy', await until(() => sheet.isVisible()))
    await shot(page, `${engine}-where-to-buy`)
    world.set('paying')
    await sheet.getByRole('button', { name: 'I’ve subscribed' }).click()
    check(
      where,
      'once there is a subscription the sheet goes, and so does the line',
      await until(async () => !(await sheet.isVisible()) && !ANY_WORD.test(await text(page))),
      (await text(page)).slice(0, 200),
    )
  } finally {
    await world.close()
  }
}

/** In the iPhone app, Subscribe opens the plans, and the server is asked again once they have gone. */
async function subscribeInApp(
  browser,
  engine,
) {
  const where = `${engine}, the iPhone app`
  const world = await ownHost(browser, { inApp: true })
  const { page, site } = world
  // The tag a purchase carries: the store's routes are not served here, so the route that hands it out stands in.
  site.state.api.set('/api/store/token', { token: crypto.randomUUID() })
  try {
    world.set('month-over')
    await world.open()
    await shot(page, `${engine}-app-month-over-dashboard`)
    const asked = site.state.requests.filter(({ path }) => path === '/api/access/status').length
    await page.getByRole('button', { name: 'Subscribe', exact: true }).click()
    check(
      where,
      'Subscribe opens the plans with the server’s tag',
      await until(async () => (await page.evaluate(() => window.opsAsked)).includes('openStore')),
      (await page.evaluate(() => window.opsAsked)).join(', '),
    )
    check(
      where,
      'and asks the server again once they have gone',
      await until(async () => site.state.requests.filter(({ path }) => path === '/api/access/status').length > asked),
    )
    world.set('last-week')
    await world.open()
    check(where, 'the last week offers the plans', await until(() => says(page, 'See the plans')))
    await shot(page, `${engine}-app-last-week-dashboard`)
  } finally {
    await world.close()
  }
}

/** A purchase in the iPhone app: nothing is said before the server has answered for it, and then what it came to. */
async function buyInApp(
  browser,
  engine,
) {
  const where = `${engine}, buying in the iPhone app`
  const world = await ownHost(browser, { inApp: true })
  const { page, site } = world
  const CLAIM = '/api/store/apple/transactions'
  const bought = { ok: true, outcome: 'purchased', transactions: [{ transactionId: '2000000000000001' }] }
  site.state.api.set('/api/store/token', { token: crypto.randomUUID() })
  const region = (name) => page.getByRole('region', { name })
  const subscribe = async (says) => {
    await page.evaluate((answer) => (window.storeSays = answer), says)
    await page.getByRole('button', { name: 'Subscribe', exact: true }).click()
  }
  try {
    world.set('month-over')
    await world.open()
    // The server's answer to the claim is held, so what the page says while it waits can be seen.
    site.state.api.set(CLAIM, () => {
      world.set('paying')
      return { entitlement: { state: 'paying', entitled: true } }
    })
    const release = site.hold(CLAIM)
    await subscribe(bought)
    check(
      where,
      'it is confirming while the server is asked',
      await until(() => region('Confirming your purchase…').isVisible()),
    )
    await shot(page, `${engine}-buy-confirming`)
    release()
    check(where, 'and thanks only once it has answered', await until(() => region('Thank you').isVisible()))
    check(
      where,
      'the card that said why has gone',
      await until(async () => !(await says(page, 'Your free month ended'))),
    )
    await shot(page, `${engine}-buy-thank-you`)
    await region('Thank you').getByRole('button', { name: 'Close' }).click()
    check(
      where,
      '× takes the thanks away, and nothing else is said',
      await until(async () => !ANY_WORD.test(await text(page)) && !(await says(page, 'Thank you'))),
    )

    world.set('month-over')
    await world.open()
    site.state.api.set(CLAIM, () => Response.json({ code: 'bound_elsewhere' }, { status: 409 }))
    await subscribe(bought)
    const sheet = page.getByRole('alertdialog', { name: 'This subscription is used by another Keel account' })
    check(where, 'another Keel account’s says whose it is', await until(() => sheet.isVisible()))
    await shot(page, `${engine}-buy-elsewhere`)
    await sheet.getByRole('button', { name: 'OK' }).click()

    site.state.api.set(CLAIM, () => Response.json({ code: 'try_again' }, { status: 503 }))
    await subscribe(bought)
    check(
      where,
      'one the server could not answer for says so, with a way to try again',
      await until(() => region('Apple has your purchase').getByRole('button', { name: 'Try now' }).isVisible()),
    )
    await shot(page, `${engine}-buy-unconfirmed`)

    await world.open()
    await subscribe({ ok: true, outcome: 'awaitingApproval' })
    check(where, 'one that needs approval says it waits', await until(() => region('Waiting for approval').isVisible()))
    await shot(page, `${engine}-buy-waiting`)
    await region('Waiting for approval').getByRole('button', { name: 'Close' }).click()
    check(
      where,
      'closed, the card comes back, with a quiet line that a purchase still waits',
      await until(
        async () =>
          (await says(page, 'A purchase is waiting for approval.')) && (await says(page, 'Your free month ended')),
      ),
    )
    await shot(page, `${engine}-buy-waiting-closed`)

    await world.open()
    site.state.api.set(CLAIM, () => ({ entitlement: { state: 'refunded', entitled: false } }))
    await subscribe(bought)
    check(
      where,
      'one the server says no longer runs says so, rather than nothing',
      await until(() => region('This subscription isn’t running').isVisible()),
    )
    await shot(page, `${engine}-buy-not-running`)
  } finally {
    await world.close()
  }
}

/** Changing something without a subscription: what is pressed asks for it, and what is typed stays. */
async function changesWithout(
  browser,
  engine,
) {
  const where = `${engine}, changing something without a subscription`
  const world = await ownHost(browser)
  const { page } = world
  const add = () => page.getByRole('button', { name: 'Add transaction' }).first()
  const sheet = page.getByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
  const form = (name) => page.getByRole('dialog', { name })
  const type = async (into) => {
    await into.getByLabel('Description').filter({ visible: true }).first().fill('Typed before the end')
    await into
      .getByLabel(/^Amount/)
      .filter({ visible: true })
      .first()
      .fill('12.50')
  }
  try {
    world.set('month-over')
    await world.open()
    await add().click()
    check(where, '+ says where to buy it, in a browser', await until(() => sheet.isVisible()))
    await sheet.getByRole('button', { name: 'Not now' }).click()
    check(where, 'and opens no form without it', await until(async () => (await form('New transaction').count()) === 0))

    await tab(page, 'Transactions')
    await page.getByText('Corner cafe, saved copy').first().click()
    const opened = form('Edit transaction')
    check(where, 'a payment opens, to read', await until(() => opened.isVisible()))
    await opened.getByRole('button', { name: 'Save changes' }).click()
    check(where, 'its Save says where to buy', await until(() => sheet.isVisible()))
    await shot(page, `${engine}-sheet-for-a-save`)
    await sheet.getByRole('button', { name: 'Not now' }).click()
    check(
      where,
      'closed, the form stays and says why it was not saved',
      (await until(() => says(page, 'Not saved: your free month is over.'))) && (await opened.isVisible()),
    )
    await shot(page, `${engine}-not-saved-edit`)
    // Closed by any route, the sheet gives the keyboard back to Save, and Tab stays in the form, not the page behind it.
    const backOnSave = async (route) => {
      const back = await until(() =>
        page.evaluate(() => document.activeElement?.textContent?.trim() === 'Save changes'),
      )
      await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab')
      const inForm = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"][aria-label="Edit transaction"], [role="dialog"]')),
      )
      check(where, `closed with ${route}, the keyboard is back on Save and Tab stays in the form`, back && inForm)
    }
    await backOnSave('Not now')
    await opened.getByRole('button', { name: 'Save changes' }).click()
    await until(() => sheet.isVisible())
    await page.keyboard.press('Escape')
    await until(async () => (await sheet.count()) === 0)
    await backOnSave('Escape')
    await opened.getByRole('button', { name: 'Close' }).click()

    // The month ends while she types: the server refuses the save, and nothing she typed is lost.
    world.set('last-week')
    await world.open()
    await add().click()
    const adding = form('New transaction')
    await until(() => adding.isVisible())
    await type(adding)
    world.set('month-over')
    await adding.getByRole('button', { name: 'Add transaction' }).click()
    check(
      where,
      'a save the server refuses keeps the form with what is typed, and says why',
      (await until(() => says(page, 'Not saved: your free month is over.'))) &&
        (await adding.isVisible()) &&
        (await adding.getByLabel('Description').filter({ visible: true }).first().inputValue()) ===
          'Typed before the end',
    )
    await shot(page, `${engine}-not-saved-refused`)

    // Keel can't check a paying person's subscription: + offers Try again, never the plans.
    const back = world.unreadable()
    await world.open()
    await add().click()
    const checking = page.getByRole('alertdialog', { name: 'Keel can’t check your subscription right now' })
    check(
      where,
      'while Keel can’t check, + says so with Try again, and never where to buy',
      (await until(() => checking.isVisible())) &&
        (await checking.getByRole('button', { name: 'Try again' }).isVisible()) &&
        (await sheet.count()) === 0 &&
        (await form('New transaction').count()) === 0,
    )
    await shot(page, `${engine}-cant-check-add`)
    back()
    world.set('paying')
    await checking.getByRole('button', { name: 'Try again' }).click()
    check(where, 'and opens the form once Keel can check', await until(() => form('New transaction').isVisible()))
  } finally {
    await world.close()
  }
}

/**
 * The "Not saved" line over a payment's form leaves its buttons uncovered: at 320 and 430 px, with text at 100% and
 * 150%, at full height and at 390 px high with a field focused (where a phone keyboard leaves the form). And after the
 * page narrows from 393 to 320 px while the line is up, the line is not cut and its Subscribe is on the screen.
 */
async function notSavedRoom(
  browser,
  engine,
) {
  // Whether a press at the middle of each named button lands on it, not on what is over it. With `reach`, a button that
  // is not is first scrolled into the sheet's view above the line, as a person would scroll to it.
  const uncovered = (
    page,
    names,
    reach,
  ) =>
    page.evaluate(
      ([wanted, scroll]) => {
        const sheet = document.querySelector('[role="dialog"]')
        const line = document.querySelector('[role="status"] button[aria-label^="Subscribe: Not saved"]')
        const lineTop = line?.closest('[role="status"]')?.getBoundingClientRect().top ?? window.innerHeight
        const lands = (button) => {
          const box = button.getBoundingClientRect()
          return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
        }
        return wanted.map((name) => {
          const button = [...(sheet?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === name)
          if (!button) return `${name}: missing`
          if (!lands(button) && scroll && sheet) {
            button.scrollIntoView({ block: 'nearest' })
            const over = button.getBoundingClientRect().bottom + 4 - lineTop
            if (over > 0) sheet.scrollTop += over
          }
          if (lands(button)) return ''
          const box = button.getBoundingClientRect()
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          return `${name}: under ${hit?.textContent?.trim().slice(0, 24) ?? 'nothing'}`
        })
      },
      [names, reach],
    )
  // The line whole: its box not cut down by the fold it sits in, and its button on the screen and pressable.
  const lineWhole = (page) =>
    page.evaluate(() => {
      const button = document.querySelector('[role="status"] button[aria-label^="Subscribe: Not saved"]')
      const bubble = button?.closest('[role="status"]')
      if (!button || !bubble) return 'no line'
      const fold = bubble.parentElement?.parentElement
      const cut = fold && fold.getBoundingClientRect().height + 1 < bubble.getBoundingClientRect().height
      const box = button.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      if (cut) return 'cut by its fold'
      if (box.bottom > window.innerHeight)
        return `Subscribe below the screen by ${Math.round(box.bottom - window.innerHeight)}px`
      return button.contains(hit) ? '' : 'Subscribe covered'
    })
  // Save, just pressed, is uncovered where it is; the others can be scrolled to.
  const buttonsClear = async (page) => [
    ...(await uncovered(page, ['Save changes'], false)),
    ...(await uncovered(page, ['Duplicate', 'Delete'], true)),
  ]
  for (const fontScale of [1, 1.5]) {
    const world = await ownHost(browser, { viewport: NARROW, fontScale })
    const { page } = world
    try {
      world.set('month-over')
      await world.open()
      await tab(page, 'Transactions')
      const cases = [
        [NARROW.width, 812, false],
        [NARROW.width, 390, true],
        [LARGE_PHONE.width, 812, false],
        [LARGE_PHONE.width, 390, true],
        [PHONE.width, 390, true],
        [393, 390, true],
      ]
      for (const [width, height, typing] of cases) {
        const where = `${engine}, "Not saved" over a payment, ${width}x${height}, text at ${fontScale * 100}%`
        // Each on a page of its own, so the line arrives with no room held from the one before, and grows as it does.
        await page.goto('about:blank')
        await page.setViewportSize({ width, height: 812 })
        await world.open()
        await tab(page, 'Transactions')
        await page.getByText('Corner cafe, saved copy').first().click()
        const opened = page.getByRole('dialog', { name: 'Edit transaction' })
        await until(() => opened.isVisible())
        if (typing) {
          await page.setViewportSize({ width, height })
          await opened.getByLabel('Description').filter({ visible: true }).first().focus()
          await page.waitForTimeout(500)
        }
        await opened.getByRole('button', { name: 'Save changes' }).click()
        const sheet = page.getByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
        await until(() => sheet.isVisible())
        await sheet.getByRole('button', { name: 'Not now' }).click()
        await until(() => says(page, 'Not saved: your free month is over.'))
        // The line has folded in and published its room; and it is still so later, when a room that grew in steps has
        // settled. Save is read where it is, before anything here scrolls.
        await page.waitForTimeout(700)
        const soon = (await uncovered(page, ['Save changes'], false)).filter(Boolean)
        await page.waitForTimeout(2300)
        const later = (await uncovered(page, ['Save changes'], false)).filter(Boolean)
        check(
          where,
          'leaves Save changes uncovered while it is up',
          soon.length + later.length === 0,
          [...soon, ...later].join('; '),
        )
        const under = (await buttonsClear(page)).filter(Boolean)
        check(
          where,
          'leaves Save changes uncovered, and Duplicate and Delete in reach',
          under.length === 0,
          under.join('; '),
        )
        const line = await lineWhole(page)
        check(where, 'and is whole, with its Subscribe on the screen', line === '', line)
        await opened.getByRole('button', { name: 'Close' }).click()
        await until(async () => (await opened.count()) === 0)
      }

      // With the line up, a field tapped and then the view cut short, as a keyboard does: the field stays on the screen.
      if (fontScale === 1) {
        const where = `${engine}, "Not saved" up, a field tapped, then the keyboard`
        await page.setViewportSize({ width: NARROW.width, height: 812 })
        await page.getByText('Corner cafe, saved copy').first().click()
        const opened = page.getByRole('dialog', { name: 'Edit transaction' })
        await until(() => opened.isVisible())
        await opened.getByRole('button', { name: 'Save changes' }).click()
        const sheet = page.getByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
        await until(() => sheet.isVisible())
        await sheet.getByRole('button', { name: 'Not now' }).click()
        await until(() => says(page, 'Not saved: your free month is over.'))
        await page.waitForTimeout(700)
        const field = opened.getByLabel('Description').filter({ visible: true }).first()
        await field.click()
        await page.setViewportSize({ width: NARROW.width, height: 390 })
        await page.waitForTimeout(600)
        const box = await field.boundingBox()
        check(
          where,
          'the field stays on the screen',
          box !== null && box.y >= 0 && box.y + box.height <= 390,
          JSON.stringify(box),
        )
        await page.setViewportSize({ width: NARROW.width, height: 812 })
        await opened.getByRole('button', { name: 'Close' }).click()
        await until(async () => (await opened.count()) === 0)
      }

      // The page narrows while the line is up: the line wraps taller, and still fits.
      const where = `${engine}, "Not saved" over a payment, 393 to 320 px, text at ${fontScale * 100}%`
      await page.setViewportSize({ width: 393, height: 812 })
      await page.getByText('Corner cafe, saved copy').first().click()
      const opened = page.getByRole('dialog', { name: 'Edit transaction' })
      await until(() => opened.isVisible())
      await opened.getByRole('button', { name: 'Save changes' }).click()
      const sheet = page.getByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
      await until(() => sheet.isVisible())
      await sheet.getByRole('button', { name: 'Not now' }).click()
      await until(() => says(page, 'Not saved: your free month is over.'))
      await page.waitForTimeout(700)
      await page.setViewportSize({ width: NARROW.width, height: 812 })
      await page.waitForTimeout(500)
      const line = await lineWhole(page)
      check(where, 'the line is whole, with its Subscribe on the screen', line === '', line)
      const under = (await buttonsClear(page)).filter(Boolean)
      check(where, 'and the form’s buttons are uncovered or in reach', under.length === 0, under.join('; '))
      await shot(page, `${engine}-not-saved-narrowed-${fontScale * 100}`)
    } finally {
      await world.close()
    }
  }
}

/** In the iPhone app, + opens the plans, and once the purchase is hers the form it was pressed for. */
async function addInApp(
  browser,
  engine,
) {
  const where = `${engine}, + in the iPhone app`
  const world = await ownHost(browser, { inApp: true })
  const { page, site } = world
  site.state.api.set('/api/store/token', { token: crypto.randomUUID() })
  site.state.api.set('/api/store/apple/transactions', () => {
    world.set('paying')
    return { entitlement: { state: 'paying', entitled: true } }
  })
  try {
    world.set('month-over')
    await world.open()
    // A Save pressed in the app and cancelled at Apple's: the keyboard goes back to Save, and Tab stays in the form.
    await tab(page, 'Transactions')
    await page.getByText('Corner cafe, saved copy').first().click()
    const opened = page.getByRole('dialog', { name: 'Edit transaction' })
    await until(() => opened.isVisible())
    await opened.getByRole('button', { name: 'Save changes' }).click()
    check(
      where,
      'a Save cancelled at Apple’s says it was not saved',
      await until(() => says(page, 'Not saved: your free month is over.')),
    )
    const back = await until(() => page.evaluate(() => document.activeElement?.textContent?.trim() === 'Save changes'))
    await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab')
    const inForm = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))
    check(where, 'and the keyboard is back on Save, Tab staying in the form', back && inForm)
    await opened.getByRole('button', { name: 'Close' }).click()
    await until(async () => (await opened.count()) === 0)
    await tab(page, 'Dashboard')
    await page.evaluate(
      () =>
        (window.storeSays = { ok: true, outcome: 'purchased', transactions: [{ transactionId: '2000000000000001' }] }),
    )
    await page.getByRole('button', { name: 'Add transaction' }).first().click()
    check(
      where,
      'the form opens once the purchase is hers, with a short thanks over it',
      (await until(() => page.getByRole('dialog', { name: 'New transaction' }).isVisible())) &&
        (await says(page, 'Thank you')),
    )
    await shot(page, `${engine}-add-thank-you`)
  } finally {
    await world.close()
  }
}

const KEPT = /^Keel keeps your ledger until the \d{1,2}(st|nd|rd|th) of [A-Z][a-z]+ \d{4}\. /

/** What Settings, Account says of each state, as it says it, and of the day the ledger may be removed, as the Dashboard does. */
const SETTINGS = {
  quiet: ['Free month', /^Until \d{1,2} [A-Z][a-z]+ \d{4}\. After that/],
  'month-over': [
    'No subscription',
    /^Your free month ended on \d{1,2} [A-Z][a-z]+ \d{4}\. To subscribe, open/,
    /^Keel keeps your ledger until the \d{1,2}(st|nd|rd|th) of [A-Z][a-z]+ \d{4}\. If you haven’t subscribed by then/,
  ],
  'near-removal': ['No subscription', /^Your free month ended on /, new RegExp(`${KEPT.source}That’s in \\d+ days\\.`)],
  'removal-passed': ['No subscription', /^Your free month ended on /, /^Your data can be deleted any day now\. /],
  paying: ['Keel monthly', /^Renews on \d{1,2} [A-Z][a-z]+ \d{4}\.$/],
  'paying-yearly': ['Keel yearly', /^Renews on \d{1,2} [A-Z][a-z]+ \d{4}\.$/],
  cancelled: ['Keel monthly, cancelled', /^Everything works until \d{1,2} [A-Z][a-z]+ \d{4}\. After that/],
  grace: ['Apple couldn’t take your payment', /^Everything still works until/],
  'payment-failed': ['Apple couldn’t take your payment', /^You can look and export\./],
  refunded: ['No subscription', /^Apple refunded it on \d{1,2} [A-Z][a-z]+ \d{4}\. To subscribe/],
  ended: ['No subscription', /^Your subscription ended on \d{1,2} [A-Z][a-z]+ \d{4}\. To subscribe/],
  never: ['No subscription', /^Keel is read-only without a subscription\. To subscribe/],
}

/** Settings, Account, Subscription: each state named, with the egg, and nothing of it at the old address. */
async function settingsPart(
  browser,
  engine,
) {
  const world = await ownHost(browser)
  const { page } = world
  const toAccount = async () => {
    await tab(page, 'Settings')
    await page.getByRole('tab', { name: 'Account' }).click()
    await page.getByRole('heading', { name: 'Subscription' }).waitFor({ timeout: 10_000 })
  }
  const card = () => page.getByRole('heading', { name: 'Subscription' }).locator('xpath=ancestor::section[1]')
  /** What the card says under its title. */
  const linesUnderTitle = async () => (await card().innerText()).split('\n').filter(Boolean).slice(1)
  try {
    for (const [state, [name, text, removal]] of Object.entries(SETTINGS)) {
      const where = `${engine}, Settings, ${state}`
      world.set(state)
      await world.open()
      await toAccount()
      const said = await linesUnderTitle()
      check(where, `is named ${name}`, said[0] === name, said.join(' | '))
      check(where, 'and says what it means', text.test(said[1] ?? ''), said[1])
      if (removal)
        check(
          where,
          'and the day the ledger may be removed, as the Dashboard says it',
          removal.test(said[2] ?? ''),
          said[2],
        )
      if (SHOTS) {
        await page.waitForTimeout(400)
        // The add button floats over whatever is under it, and is no part of this.
        await page.getByRole('button', { name: 'Add transaction' }).evaluateAll((all) => {
          for (const button of all) button.style.visibility = 'hidden'
        })
        await card().screenshot({ path: join(SHOTS, `${engine}-settings-${state}.png`) })
      }
    }
    world.free()
    await world.open()
    await toAccount()
    check(`${engine}, Settings, free access`, 'is named so', (await linesUnderTitle())[0] === 'Free access')
    if (SHOTS) await card().screenshot({ path: join(SHOTS, `${engine}-settings-free.png`) })
    world.set('month-over')
    await world.open()
    await toAccount()
    await shot(page, `${engine}-settings-account`)
  } finally {
    await world.close()
  }
}

/** Nothing sticks out at the smallest width with larger text, light and dark, nor on a computer. */
async function fits(
  browser,
  engine,
) {
  for (const [name, options] of [
    ['320 px, text at 150%', { viewport: NARROW, fontScale: 1.5 }],
    ['320 px dark', { viewport: NARROW, colorScheme: 'dark' }],
    ['a computer', { viewport: COMPUTER }],
    ['a computer, dark', { viewport: COMPUTER, colorScheme: 'dark' }],
  ]) {
    const world = await ownHost(browser, options)
    const { page } = world
    try {
      for (const state of ['near-removal', 'month-over']) {
        world.set(state)
        await world.open()
        await until(async () => (await cardTitle(page)) !== null)
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        check(`${engine}, ${name}, ${state}`, 'nothing sticks out', wide <= 0, `${wide}px`)
        await shot(page, `${engine}-${state}-${name.replace(/[^a-z0-9]+/gi, '-')}`)
      }
    } finally {
      await world.close()
    }
  }
}

/** The old address, where Cloudflare Access signs people in: nothing of a subscription on any tab. */
async function oldAddress(
  browser,
  engine,
) {
  const login = await startLogin()
  const site = await startSite({ root: DIST, access: login.origin })
  if (SHOTS) site.state.expectRefused = ({ directive }) => directive.startsWith('style-src')
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext({ viewport: PHONE, serviceWorkers: 'block', locale: 'en-GB' })
  await context.addCookies([{ name: 'CF_Authorization', value: 'ok', url: site.origin }])
  const page = await context.newPage()
  try {
    await page.goto(site.origin)
    await openingGone(page)
    for (const name of ['Dashboard', 'Transactions', 'Analytics', 'Goals', 'Settings']) {
      if (name !== 'Dashboard') await tab(page, name)
      await page.waitForTimeout(600)
      const said = await text(page)
      check(
        `${engine}, the old address, ${name}`,
        'says nothing of a subscription',
        !ANY_WORD.test(said),
        said.slice(0, 200),
      )
      if (name === 'Dashboard' || name === 'Transactions')
        await shot(page, `${engine}-old-address-${name.toLowerCase()}`)
    }
    await page.getByRole('tab', { name: 'Account' }).click()
    await page.waitForTimeout(600)
    check(
      `${engine}, the old address, Settings, Account`,
      'has no part about a subscription',
      (await page.getByRole('heading', { name: 'Subscription' }).count()) === 0,
    )
    await shot(page, `${engine}-old-address-settings-account`)
  } finally {
    await context.close()
    await site.close().catch(() => undefined)
    await login.close?.()
  }
}

const SCENARIOS = [
  oldAddress,
  everyState,
  removalOff,
  subscribedInBrowser,
  subscribeInApp,
  buyInApp,
  changesWithout,
  notSavedRoom,
  addInApp,
  settingsPart,
  fits,
]

for (const engine of ENGINES) {
  console.log(engine)
  const browser = await LAUNCH[engine].launch()
  try {
    for (const scenario of SCENARIOS) {
      if (ONLY.length > 0 && !ONLY.some((part) => scenario.name.toLowerCase().includes(part))) continue
      await scenario(browser, engine)
    }
  } finally {
    await browser.close()
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n  - ${failures.join('\n  - ')}`)
  process.exit(1)
}
console.log('\nsubscription check passed')
