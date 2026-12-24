#!/usr/bin/env node
/**
 * Playwright check of Apple's reviewer's way in, in Chromium and WebKit, against the production build in `dist` (run
 * `npm run build` first) and the server's own routes over a database in memory (`offlineStart/signIn.mjs`). The code is
 * made when this starts and the ledger it opens is the made-up demo file.
 *
 * There is no link while the host takes no code. With one, a wrong code says so and moves no button, the right one opens
 * the demo ledger, and once the code is cleared the reviewer is signed out at the next load and the link is gone. The
 * field fits from the narrowest phone to a computer, in light and dark.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`), SHOTS=<directory> to save a picture of each
 * state in each look. Exits 1 and says what was observed if anything fails.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { openingGone } from './openingGone.mjs'
import { startSignIn } from './offlineStart/signIn.mjs'
import { startSite } from './offlineStart/site.mjs'

const DIST = process.env.DIST ?? join(import.meta.dirname, '..', 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const CODE = randomBytes(18).toString('base64url')
const SIZES = [
  ['narrow', { width: 320, height: 568 }],
  ['phone', { width: 375, height: 812 }],
  ['computer', { width: 1280, height: 800 }],
]
const LINK = 'Reviewing Keel? Enter a code'
const WRONG = 'That code didn’t work. Check it and try again.'

const failures = []

/** A picture of the page once the opening screen has gone, with the caret as it is (hiding it is one more style). */
async function picture(
  page,
  name,
) {
  if (!SHOTS) return
  await openingGone(page)
  await page.screenshot({ path: join(SHOTS, name), caret: 'initial' })
}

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

/** A site with a database of its own, taking `code` or none, and a browser that has never been there. */
async function fresh(
  browser,
  code,
  options = {},
) {
  const signIn = await startSignIn({ ledger: true, env: code ? { REVIEW_SIGN_IN_CODE: code } : {} })
  const site = await startSite({ root: DIST, signIn })
  // Chromium adds an inline style of its own for every picture, whatever it is asked, which the policy refuses. Only
  // then, and only that, is expected; without pictures, as CI runs it, every refusal fails the check.
  if (SHOTS)
    site.state.expectRefused = ({ directive, blocked }) =>
      directive === 'style-src-elem' && /^(inline)?$/.test(blocked ?? '')
  const context = await browser.newContext({ viewport: SIZES[1][1], serviceWorkers: 'block', ...options })
  return {
    signIn,
    site,
    page: await context.newPage(),
    async close() {
      await context.close()
      await site.close().catch(() => undefined)
      await signIn.close()
    },
  }
}

const shown = (locator) => locator.waitFor({ state: 'visible', timeout: 15_000 })
const link = (page) => page.getByRole('button', { name: LINK, exact: true })
const field = (page) => page.getByLabel('Review code', { exact: true })
const send = (page) => page.getByRole('button', { name: 'Sign in', exact: true })
const apple = (page) => page.getByRole('button', { name: 'Continue with Apple' })
const heading = (page) => page.getByRole('heading', { name: 'Sign in to Keel', exact: true })
/** The app is open: its tabs are there. */
const isOpen = (page) => page.getByRole('navigation').first()
const onScreen = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 160))
const boxes = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('button[data-provider]')].map((button) => {
      const { x, y } = button.getBoundingClientRect()
      return `${Math.round(x)},${Math.round(y)}`
    }),
  )

async function noCode(
  browser,
  engine,
) {
  const where = `${engine}, a host that takes no code`
  const world = await fresh(browser, null)
  try {
    await world.page.goto(world.site.origin)
    await shown(apple(world.page))
    await world.page.waitForTimeout(300)
    check(where, 'shows no link', (await link(world.page).count()) === 0, await onScreen(world.page))
    await picture(world.page, `${engine}-no-code-phone-light.png`)
  } finally {
    await world.close()
  }
}

async function signsIn(
  browser,
  engine,
) {
  const where = `${engine}, the reviewer`
  const world = await fresh(browser, CODE)
  const { page, signIn } = world
  try {
    await page.goto(world.site.origin)
    await shown(link(page))
    const before = await boxes(page)
    await link(page).click()
    await shown(field(page))
    check(
      where,
      'the field takes the keyboard',
      await field(page).evaluate((input) => input === document.activeElement),
    )
    check(where, 'opening it moves no button', `${await boxes(page)}` === `${before}`, `${await boxes(page)}`)

    await field(page).fill(`${CODE}x`)
    await send(page).click()
    await shown(page.getByText(WRONG))
    check(where, 'a wrong code moves no button', `${await boxes(page)}` === `${before}`, `${await boxes(page)}`)
    const reviewers = () =>
      signIn.db
        .prepare("SELECT u.id FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.provider = 'review'")
        .all()
    check(where, 'a wrong code makes nobody', reviewers().length === 0, JSON.stringify(reviewers()))

    await field(page).fill(CODE)
    await field(page).press('Enter')
    await shown(isOpen(page))
    check(where, 'the right code opens the review account', reviewers().length === 1, JSON.stringify(reviewers()))
    const rows = signIn.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE owner LIKE 'u%'").get().n
    check(where, 'which holds the demo ledger', rows > 50, `${rows}`)

    signIn.setSetting('REVIEW_SIGN_IN_CODE', undefined)
    await page.reload()
    await shown(heading(page))
    await shown(apple(page))
    await page.waitForTimeout(300)
    check(where, 'once the code is cleared, is signed out at the next load', true)
    check(where, 'and the link is gone', (await link(page).count()) === 0, await onScreen(page))
  } finally {
    await world.close()
  }
}

/** Every size, light and dark: the field and its button fit sideways, and a picture of each when asked. */
async function looks(
  browser,
  engine,
) {
  for (const colorScheme of ['light', 'dark']) {
    for (const [size, viewport] of SIZES) {
      const where = `${engine}, ${size}, ${colorScheme}`
      const world = await fresh(browser, CODE, { viewport, colorScheme })
      const { page } = world
      try {
        await page.goto(world.site.origin)
        await shown(link(page))
        await picture(page, `${engine}-link-${size}-${colorScheme}.png`)
        await link(page).click()
        await field(page).fill('not-the-code')
        await send(page).click()
        await shown(page.getByText(WRONG))
        const beyond = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        check(where, 'the field fits sideways', beyond <= 0, `${beyond} px beyond`)
        const [box, provider] = await Promise.all([send(page).boundingBox(), apple(page).boundingBox()])
        check(where, 'its button is as tall as the sign-in buttons', box?.height === provider?.height, `${box?.height}`)
        await picture(page, `${engine}-wrong-${size}-${colorScheme}.png`)
      } finally {
        await world.close()
      }
    }
  }
}

const SCENARIOS = [noCode, signsIn, looks]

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
