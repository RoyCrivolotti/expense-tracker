#!/usr/bin/env node
/**
 * Playwright check of the screen that starts a new ledger, in Chromium and WebKit, against the production build in `dist`
 * (run `npm run build` first) and the server's own routes over a database in memory (`offlineStart/signIn.mjs`). The people
 * and their addresses are invented, and stand-ins play Google and Apple.
 *
 * Nothing of a ledger is there or is asked for until it is started. It is started once, however Start is pressed: twice, in
 * two tabs at once, with the page loaded again in the middle, with no network, or with a session that is over. Whoever
 * pressed the wrong button is not sent back to it. And no message moves a button, from the narrowest phone to a computer,
 * in light and dark, in a wide font and with large text.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), SHOTS=<directory> to save a picture of each
 * state in each look. Exits 1 and says what was observed if anything fails.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { startSignIn } from './offlineStart/signIn.mjs'
import { startSite } from './offlineStart/site.mjs'

const DIST = process.env.DIST ?? join(import.meta.dirname, '..', 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const ANA = { sub: 'stand-in-ana', email: 'name@example.com' }
const START = '/api/auth/welcome'
const SIZES = [
  ['narrow', { width: 320, height: 568 }],
  ['phone', { width: 375, height: 812 }],
  ['computer', { width: 1280, height: 800 }],
]
/** The kind of address Apple makes up, which is long and has nowhere to break. */
const RELAY = { sub: 'stand-in-relay', email: 'q7x2m9kpd4.privaterelay.made.up@example.com' }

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

/** A site with a database of its own, and a browser that has never been there. */
async function fresh(
  browser,
  options = {},
) {
  const signIn = await startSignIn({ ledger: true })
  signIn.person = ANA
  signIn.setFree(true)
  const site = await startSite({ root: DIST, signIn })
  const context = await browser.newContext({ viewport: SIZES[1][1], serviceWorkers: 'block', ...options })
  return {
    signIn,
    site,
    context,
    page: await context.newPage(),
    people: () => signIn.db.prepare('SELECT * FROM users WHERE legacy_owner IS NULL').all(),
    /** The tables that hold anything of somebody who signed up here. */
    holding: () =>
      signIn.db
        .prepare(
          `SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'owner' WHERE m.type = 'table'`,
        )
        .all()
        .map(({ name }) => name)
        .filter((name) => signIn.db.prepare(`SELECT 1 FROM "${name}" WHERE owner LIKE 'u%' LIMIT 1`).get()),
    async close() {
      await context.close()
      await site.close().catch(() => undefined)
      await signIn.close()
    },
  }
}

const heading = (
  page,
  name,
) => page.getByRole('heading', { name, exact: true })
const isNew = (page) => heading(page, 'A new ledger')
const startButton = (page) => page.getByRole('button', { name: /^Start(ing…| my ledger)$/ })
const leaveButton = (page) => page.getByRole('button', { name: /^Sign(ing)? out…?$/ })
/** The app is open: its tabs are there. */
const isOpen = (page) => page.getByRole('navigation').first()
const shown = (locator) => locator.waitFor({ state: 'visible', timeout: 15_000 })
const onScreen = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 160))

/** Through the provider's page, as a person goes. */
async function signInWith(
  page,
  provider,
) {
  await page.getByRole('button', { name: `Continue with ${provider}` }).click()
  await page.locator('#agree').click()
}

async function arrive(world) {
  await world.page.goto(world.site.origin)
  await signInWith(world.page, 'Apple')
  await shown(isNew(world.page))
}

async function startsOne(
  browser,
  engine,
) {
  const where = `${engine}, a first sign-in`
  const world = await fresh(browser)
  const { page, site } = world
  try {
    await arrive(world)
    const before = world.people()[0]
    check(where, 'has no ledger, and nothing saved', before.welcomed_at === null && world.holding().length === 0)
    const asked = site.state.requests.map(({ path }) => path).filter((path) => path.startsWith('/api/'))
    const beyond = asked.filter((path) => !/^\/api\/(auth\/|access\/status)/.test(path))
    check(where, 'asks for nothing of a ledger', beyond.length === 0, beyond.join(', '))
    const refused = await page.evaluate(() =>
      Promise.all(
        ['/api/expenses/reference', '/api/recommendations', '/api/account/sign-ins', '/api/store/token'].map((path) =>
          fetch(path).then((answer) => answer.status),
        ),
      ),
    )
    check(
      where,
      'is refused what it asks for all the same',
      refused.every((status) => status === 409),
      refused.join(', '),
    )

    await startButton(page).dblclick()
    await shown(isOpen(page))
    const starts = site.state.requests.filter(({ path }) => path === START).length
    check(where, 'Start pressed twice is sent once', starts === 1, `${starts}`)
    const after = world.people()[0]
    check(where, 'the date and the version of the terms are kept', Boolean(after.welcomed_at && after.terms_version))
    // The app's first read of any ledger gives it a revision, which holds nothing of the person's.
    const holding = world.holding().filter((table) => table !== 'owner_revision')
    check(where, 'and the ledger is empty', holding.length === 0, holding.join(', '))

    await page.goBack().catch(() => undefined)
    await page.goto(`${site.origin}/`)
    await shown(isOpen(page))
    check(where, 'does not see the screen again', (await isNew(page).count()) === 0, await onScreen(page))
    check(where, 'the date did not move', world.people()[0].welcomed_at === after.welcomed_at)
  } finally {
    await world.close()
  }
}

async function twoTabs(
  browser,
  engine,
) {
  const where = `${engine}, two tabs`
  const world = await fresh(browser)
  const { context, page, site } = world
  try {
    await arrive(world)
    const [other, third] = [await context.newPage(), await context.newPage()]
    for (const tab of [other, third]) {
      await tab.goto(site.origin)
      await shown(isNew(tab))
    }
    const release = site.hold(START)
    await Promise.all([startButton(page).click(), startButton(other).click()])
    release()
    await Promise.all([shown(isOpen(page)), shown(isOpen(other))])
    check(where, 'Start in both at once opens both', true)
    const people = world.people()
    check(where, 'and there is one person, with one ledger', people.length === 1 && people[0].welcomed_at !== null)
    // Headless browsers never hide a tab, so what one does on being looked at is asked for by its event.
    await third.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await shown(isOpen(third))
    check(where, 'a third that was left open opens when it is looked at', true)
  } finally {
    await world.close()
  }
}

async function loadedAgain(
  browser,
  engine,
) {
  const where = `${engine}, loaded again while it starts`
  const world = await fresh(browser)
  const { page, site } = world
  try {
    await arrive(world)
    const release = site.hold(START)
    await startButton(page).click()
    await page.reload()
    await shown(isNew(page))
    release()
    check(where, 'shows the screen still', true)
    await startButton(page).click()
    await shown(isOpen(page))
    check(where, 'and opens on the next press', true)
  } finally {
    await world.close()
  }
}

async function noNetwork(
  browser,
  engine,
) {
  const where = `${engine}, no network`
  const world = await fresh(browser)
  const { context, page, site } = world
  try {
    await arrive(world)
    await context.setOffline(true)
    await shown(page.getByRole('status').getByText('Connect to the internet to start your ledger or sign out.'))
    // Playwright waits for a button that is off to be on; a finger does not.
    await startButton(page).click({ force: true })
    await leaveButton(page).click({ force: true })
    const sent = site.state.requests.filter(({ path }) => path === START || path.endsWith('sign-out')).length
    check(where, 'Start and Sign out are off', sent === 0, `${sent} sent`)
    await context.setOffline(false)
    await startButton(page).click()
    await shown(isOpen(page))
    check(where, 'and Start works once it is back', true)
  } finally {
    await world.close()
  }
}

async function lostAnswer(
  browser,
  engine,
) {
  const where = `${engine}, an answer that is lost`
  const world = await fresh(browser)
  const { page, site, signIn } = world
  try {
    await arrive(world)
    site.state.failing.set(START, 'cut')
    await startButton(page).click()
    await shown(page.getByRole('status').getByText('Can’t reach Keel. Check your connection and try again.'))
    signIn.setStarted(true)
    const first = world.people()[0].welcomed_at
    site.state.failing.clear()
    await startButton(page).click()
    await shown(isOpen(page))
    check(where, 'pressed again opens the ledger that was started', world.people()[0].welcomed_at === first)
  } finally {
    await world.close()
  }
}

async function sessionOver(
  browser,
  engine,
) {
  for (const [how, over, says] of [
    ['ran out', (signIn) => signIn.loseSessions(), 'Your sign-in has ended. Sign in to continue.'],
    [
      'was ended on another device',
      (signIn) => signIn.endSessions('everywhere'),
      'You were signed out on all your devices. Everything you saved is still in your account.',
    ],
  ]) {
    const where = `${engine}, a session that ${how}`
    const world = await fresh(browser)
    const { page, signIn } = world
    try {
      await arrive(world)
      await over(signIn)
      await startButton(page).click()
      await shown(heading(page, 'Sign in to Keel'))
      await shown(page.getByRole('status').getByText(says))
      check(where, 'shows where to sign in, and why', true)
      check(where, 'and starts nothing', world.people()[0].welcomed_at === null)
    } finally {
      await world.close()
    }
  }
}

async function wrongButton(
  browser,
  engine,
) {
  const where = `${engine}, the wrong button`
  const world = await fresh(browser)
  const { page, signIn } = world
  const hint = (words) => page.getByText(words, { exact: true }).last()
  try {
    await page.goto(world.site.origin)
    await signInWith(page, 'Google')
    await shown(isNew(page))
    await startButton(page).click()
    await shown(isOpen(page))
    await signIn.endSessions('signed-out')
    await page.reload()
    await shown(hint('Last time you used Google.'))

    signIn.person = { sub: 'stand-in-ana-at-apple', email: ANA.email }
    await signInWith(page, 'Apple')
    await shown(isNew(page))
    check(where, 'the same address at Apple is another person', world.people().length === 2)
    await leaveButton(page).click()
    await shown(heading(page, 'Sign in to Keel'))
    await shown(hint('Last time you used Google.'))
    check(where, 'signed out, the line still names the button of the ledger', true)
    check(where, 'and nothing was started', world.people().filter((person) => person.welcomed_at).length === 1)
  } catch (error) {
    check(where, 'goes as it should', false, `${String(error).split('\n')[0]}; ${await onScreen(page)}`)
  } finally {
    await world.close()
  }
}

async function bothPages(
  browser,
  engine,
) {
  const where = `${engine}, the terms`
  const world = await fresh(browser)
  const { page } = world
  try {
    await arrive(world)
    for (const [link, path] of [
      ['Terms of use', '/terms'],
      ['Privacy policy', '/privacy'],
    ]) {
      await page.getByRole('link', { name: link }).click()
      await page.waitForURL(`**${path}`)
      await shown(heading(page, link))
      await page.goBack()
      await shown(isNew(page))
    }
    check(where, 'both open, and the way back leads here', true)
    await startButton(page).click()
    await shown(isOpen(page))
    check(where, 'and Start works then', true)
  } finally {
    await world.close()
  }
}

/** Where what can be pressed lies, and how far the page goes beyond its edge. */
const places = (page) =>
  page.evaluate(() => {
    const of = (each) => {
      const { top, height } = each.getBoundingClientRect()
      return Math.round((top + window.scrollY) * 2) / 2 + Math.round(height) / 1000
    }
    return {
      at: [...document.querySelectorAll('main button, main a')].slice(1).map(of),
      beyond: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tall: document.documentElement.scrollHeight,
    }
  })

/** The states of the screen, each with what brings it about and what takes it away. */
const STATES = [
  ['rest', () => undefined, () => undefined],
  [
    'starting',
    async ({ page, site, kept }) => {
      kept.release = site.hold(START)
      await startButton(page).click()
      await shown(page.getByRole('button', { name: 'Starting…' }))
    },
    async ({ page, site, kept }) => {
      site.state.failing.set(START, 500)
      kept.release()
      await shown(page.getByRole('button', { name: 'Start my ledger' }))
    },
  ],
  ['failed', ({ page }) => shown(page.getByRole('status').getByText('Something went wrong in Keel.')), () => undefined],
  [
    'unreachable',
    async ({ page, site }) => {
      site.state.failing.set(START, 'cut')
      await startButton(page).click()
      await shown(page.getByRole('status').getByText('Can’t reach Keel.'))
    },
    () => undefined,
  ],
  [
    'still-signed-in',
    async ({ page, site }) => {
      site.state.failing.set('/api/auth/sign-out', 'cut')
      await leaveButton(page).click()
      await shown(page.getByRole('status').getByText('You’re still signed in'))
    },
    () => undefined,
  ],
  [
    'offline',
    async ({ page, context }) => {
      await context.setOffline(true)
      await shown(page.getByRole('status').getByText('You’re offline.'))
    },
    ({ context }) => context.setOffline(false),
  ],
]

/** Lets what is moving come to rest, however long that takes. */
const still = (page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((each) => each.effect?.getComputedTiming().iterations !== Infinity)
        .map((each) => each.finished.catch(() => undefined)),
    ).then(() => undefined),
  )

async function looks(
  browser,
  engine,
) {
  for (const [size, viewport] of SIZES) {
    for (const colorScheme of ['light', 'dark']) {
      const where = `${engine}, ${size}, ${colorScheme}`
      const world = await fresh(browser, { viewport, colorScheme, deviceScaleFactor: 2, locale: 'en-GB' })
      const { page } = world
      const at = { ...world, kept: {} }
      // A picture in WebKit puts a style of its own in the page, which the policy stops.
      if (SHOTS) world.site.state.expectRefused = ({ directive }) => directive.startsWith('style-src')
      try {
        if (size === 'narrow') world.signIn.person = RELAY
        await arrive(world)
        await still(page)
        const rest = await places(page)
        for (const [state, begin, end] of STATES) {
          await begin(at)
          await still(page)
          const now = await places(page)
          check(
            where,
            `${state} moves nothing that can be pressed`,
            JSON.stringify(now) === JSON.stringify(rest),
            `${JSON.stringify(now)} after ${JSON.stringify(rest)}`,
          )
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `${engine}-${state}-${size}-${colorScheme}.png`) })
          await end(at)
        }
        check(where, 'fits sideways', rest.beyond <= 0, `${rest.beyond} px beyond`)
        if (size !== 'narrow') check(where, 'fits with no scrolling', rest.tall <= viewport.height, `${rest.tall} px`)
        const out = await page.getByRole('button', { name: 'Sign out' }).boundingBox()
        const inBox = await page
          .getByRole('button', { name: 'Sign out' })
          .evaluate((button) => button.parentElement?.contains(document.querySelector('main h1 + div p')) === true)
        check(where, 'Sign out is in the account box', inBox)
        check(
          where,
          'and in view with no scrolling',
          out !== null && out.y + out.height <= viewport.height,
          `${out?.y}`,
        )
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '150%'
          document.body.style.fontFamily = 'Verdana, sans-serif'
        })
        const large = await places(page)
        check(where, 'fits sideways with large text in a wide font', large.beyond <= 0, `${large.beyond} px beyond`)
        if (SHOTS)
          await page.screenshot({ path: join(SHOTS, `${engine}-large-${size}-${colorScheme}.png`), fullPage: true })
      } finally {
        await world.close()
      }
    }
  }
}

const SCENARIOS = [startsOne, twoTabs, loadedAgain, noNetwork, lostAnswer, sessionOver, wrongButton, bothPages, looks]

for (const engine of ENGINES) {
  console.log(engine)
  const browser = await { chromium, webkit }[engine].launch()
  try {
    for (const scenario of SCENARIOS)
      await scenario(browser, engine).catch((error) =>
        check(engine, `${scenario.name} runs to its end`, false, String(error).split('\n').slice(0, 4).join(' ')),
      )
  } finally {
    await browser.close()
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n${failures.map((failure) => `  - ${failure}`).join('\n')}`)
  process.exit(1)
}
console.log('\nevery check passed')
