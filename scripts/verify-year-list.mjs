#!/usr/bin/env node
/**
 * Playwright check of the row under the Goals plan chart on a phone and the sheet it opens, in Chromium and WebKit. The
 * demo plan is given six scenarios with long names, which with the plan from today makes seven lines, two of them hidden,
 * and at 320, 375, 393 and 430px, on a short phone and a tall one, at 100 and 150% text, light and dark:
 *
 * - the row is 44px or more tall, its words are inside it, and pressing a year on the chart, opening the sheet and closing
 *   it move nothing on the page: the chart, the row and what is under them stay to the half pixel;
 * - a year pressed is named in the row, heads the sheet, and is still pressed after the sheet is closed;
 * - the sheet lists every line with nothing cut, over anything else or past its edge, in every year, and the words of a
 *   hidden line are still 4.5:1;
 * - Previous year, Next year and Close are 44px each way, stay where they are from year to year whatever the year holds,
 *   and stay in view and in reach when the sheet is scrolled to its end;
 * - the card a press shows is never over any of the row, wherever the chart is on the screen, and is there as long as the
 *   chart is and there is room for a line of it, above the chart or under the row, and whole where it fits on either side.
 *
 * Then by keyboard alone: Tab reaches the row from the chart, Enter opens the sheet, the arrow in it keeps the focus,
 * Escape leaves it and the focus is on the row again.
 *
 * What it measures does not depend on the day it runs or on the width of the font. By hand, and in
 * `verify-goals-browser.yml`. Starts its own dev server on CAPTURE_PORT (5173 unless set), with DOCS_CAPTURE=1 so it has
 * the demo data and nothing real. ENGINES picks the browsers (both unless set). Exits 1 and says what was measured if
 * anything fails.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { launchOnDay } from './checkDay.mjs'
import { openingGone } from './openingGone.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }
const SCREENS = [
  [320, 568],
  [375, 667],
  [393, 852],
  [430, 932],
]
const TEXT_SIZES = [16, 24]
const SCHEMES = ['light', 'dark']
const NAMES = [
  'Keep renting and invest everything until sixty',
  'Buy a flat in year 10 and keep investing (a quarter down, 25-year loan)',
  'Take_a_sabbatical_year_then_invest_twice_as_much',
  'Buy a flat in year 10 and keep investing (a third down, 30-year loan)',
  'Start a business in year 3 and invest what it earns after year 8',
  'Buy a house with a friend in year 10 and split every cost (20% down)',
]
/** Six scenarios and the plan from today. */
const LINES = 7

const failures = []
let checks = 0

function check(
  where,
  what,
  ok,
  measured,
) {
  checks += 1
  if (ok) return
  console.log(`  FAIL ${where}: ${what}: ${JSON.stringify(measured)?.slice(0, 400)}`)
  failures.push(`${where}: ${what}`)
}

/** Invented plans: one ends early, one starts late, one starts first and runs longest, half of them buy. */
const SCENARIOS = NAMES.map((name, i) => ({
  name,
  sortOrder: i,
  startInvestedCents: 30_000_000,
  monthlyContributionCents: 100_000 + i * 20_000,
  expectedRealReturn: 0.07,
  horizonYears: [30, 30, 12, 30, 32, 30][i],
  planStartDate: ['2026-07-01', '2026-07-01', '2026-07-01', '2028-07-01', '2025-03-01', '2026-07-01'][i],
  housePriceCents: 42_000_000,
  downPaymentFraction: 0.25,
  housePurchaseYear: i % 2 === 1 ? 10 : null,
  transactionCostsCents: 50_000,
  mortgageTermYears: 30,
  mortgageRateAnnual: 0.03,
  houseAppreciationRate: 0.025,
  rentMonthlyCents: 120_000,
  annualSpendCents: 4_000_000,
  safeWithdrawalRate: 0.04,
}))

function startDev() {
  return spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], {
    cwd: ROOT,
    env: { ...process.env, DOCS_CAPTURE: '1' },
    stdio: 'ignore',
    detached: true,
  })
}

async function answers() {
  try {
    return (await fetch(BASE)).ok
  } catch {
    return false
  }
}

async function waitForServer(ms = 30000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await answers()) return
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error('Dev server did not start')
}

async function openGoals(
  browser,
  [width, height],
  textSize,
  colorScheme,
) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    locale: 'en-GB',
    reducedMotion: 'reduce',
    colorScheme,
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
  await page.route('**/fixtures/demo-goal-scenarios.json*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `export default ${JSON.stringify({ scenarios: SCENARIOS })}`,
    }),
  )
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 30000 })
  await openingGone(page)
  await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), textSize)
  for (const tab of await page.locator('button:has-text("Goals")').all()) {
    if (await tab.isVisible()) {
      await tab.tap()
      break
    }
  }
  await noMouse(page)
  const row = page.locator('button[data-keeps-reading]')
  await row.waitFor({ timeout: 15000 })
  return { context, page, row, chart: page.locator('main svg[aria-label^="Invested portfolio projection"]').first() }
}

/**
 * A tap leaves the browser's own mouse where it was, and there it would point at the chart as the page scrolls under it.
 * A phone has none, so it is put in the corner.
 */
const noMouse = (page) => page.mouse.move(1, 1)

/** Frames enough for what a press or a scroll sets off to be laid out. */
const settled = (page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))),
  )

/** Runs in the page: where the chart and the row are down the page, and how long that is; and how the row's words fit it. */
function measureRow() {
  const box = (el) => el.getBoundingClientRect()
  const row = document.querySelector('button[data-keeps-reading]')
  const chart = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  const at = box(row)
  const half = (n) => Math.round(n * 2) / 2
  return {
    places: [box(chart).top + scrollY, at.top + scrollY, at.height, document.documentElement.scrollHeight]
      .map(half)
      .join(' '),
    height: at.height,
    spills: [...row.querySelectorAll('span, strong')].filter((el) => {
      const b = box(el)
      return b.left < at.left - 0.5 || b.right > at.right + 0.5 || b.bottom > at.bottom + 0.5
    }).length,
    sideways: document.documentElement.scrollWidth - innerWidth,
  }
}

/** Runs in the page: what is wrong with the open sheet, and where its controls are. */
function measureSheet({ sheetEl, lines }) {
  const wrong = []
  const box = (el) => el.getBoundingClientRect()
  const at = box(sheetEl)
  const say = (el) => `"${el.textContent.trim().slice(0, 24)}"`
  const rows = [...sheetEl.querySelectorAll('[data-year-list] > li')]
  if (rows.length !== lines) wrong.push(`${rows.length} rows for ${lines} lines`)
  if (sheetEl.scrollWidth > sheetEl.clientWidth) wrong.push('the sheet scrolls sideways')
  const channels = (colour) => {
    const [r, g, b] = colour.match(/[\d.]+/g).map(Number)
    return colour.startsWith('color(') ? [r * 255, g * 255, b * 255] : [r, g, b]
  }
  const light = (colour) => {
    const [r, g, b] = channels(colour).map((c) =>
      c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const behind = light(getComputedStyle(sheetEl).backgroundColor)
  for (const row of rows) {
    const name = row.querySelector('[class*="name"]')
    const amount = row.querySelector('[class*="amount"]')
    const [a, b] = [box(name), box(amount)]
    if (a.right > b.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5)
      wrong.push(`${say(row)}: the name runs into its figure`)
    for (const el of [name, amount, ...row.querySelectorAll('[class*="note"], [class*="figure"], [class*="status"]')]) {
      const range = document.createRange()
      range.selectNodeContents(el)
      const words = range.getBoundingClientRect()
      if (words.left < at.left || words.right > at.right) wrong.push(`${say(el)} runs off the sheet`)
      const ink = light(getComputedStyle(el).color)
      const contrast = (Math.max(ink, behind) + 0.05) / (Math.min(ink, behind) + 0.05)
      if (contrast < 4.5) wrong.push(`${say(el)} is ${contrast.toFixed(2)}:1`)
    }
    const figure = row.querySelector('[class*="figure"]')
    if (figure && box(figure).height > parseFloat(getComputedStyle(figure).fontSize) * 2)
      wrong.push(`${say(row)}: its figure takes two lines`)
  }
  const controls = ['Previous year', 'Next year', 'Close'].map((name) => {
    const el = sheetEl.querySelector(`button[aria-label="${name}"]`)
    const b = box(el)
    // The cross is drawn smaller and takes the rest of its tap area around it, above and below.
    const height = Math.max(b.height, parseFloat(getComputedStyle(el, '::after').height) || 0)
    if (name !== 'Close' && (b.width < 43.5 || height < 43.5)) wrong.push(`${name} is ${b.width}x${height}px`)
    if (name === 'Close' && height < 43.5) wrong.push(`Close is ${height}px tall`)
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    if (!el.contains(hit)) wrong.push(`${name} is covered or out of view`)
    return [b.left, b.top].map(Math.round).join(',')
  })
  const title = box(sheetEl.querySelector('h2'))
  if (title.top < at.top || title.bottom > at.bottom) wrong.push('the year is out of view')
  return { wrong, controls: controls.join(' '), scrolls: sheetEl.scrollHeight - sheetEl.clientHeight }
}

/** Runs in the page: where the card is, whether it is over the row, and whether there is a chart and room for a card. */
function measureCard(chart) {
  const box = (el) => el.getBoundingClientRect()
  const plot = box(chart)
  const row = box(document.querySelector('button[data-keeps-reading]'))
  const bar = box(document.querySelector('[class*="bottomBar"]')).top
  const header = box(document.querySelector('header')).bottom
  const tip = document.querySelector('[role="tooltip"]')
  const drawn = tip !== null && getComputedStyle(tip).visibility === 'visible' && box(tip).height > 0
  const shown = (Math.min(plot.bottom, bar) - Math.max(plot.top, header)) / plot.height
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const room = Math.max(plot.top, bar - row.bottom)
  return {
    side: drawn ? (box(tip).top < plot.top ? 'above' : 'below') : null,
    over: drawn && box(tip).bottom > row.top + 0.5 && box(tip).top < row.bottom - 0.5,
    // Cut with room for all of it on a side: its borders, the gap it keeps and what it takes to change side allowed for.
    cut: drawn && tip.scrollHeight > tip.clientHeight + 1 && room > tip.scrollHeight + rem + 4,
    // Half the least card, and the gap it keeps.
    wanted: shown > 0.45 && room > 4 * rem,
  }
}

async function checkScreen(
  browser,
  engine,
  screen,
  textSize,
  scheme,
) {
  const where = `${engine} ${screen.join('x')}, ${textSize}px text, ${scheme}`
  const { context, page, row, chart } = await openGoals(browser, screen, textSize, scheme)
  // Two lines hidden, the plan from today among them, through the chips above the chart.
  const chips = page.locator('[data-line-chips] button')
  for (const i of [1, LINES - 1]) await chips.nth(i).evaluate((el) => el.click())
  await settled(page)

  const rest = await page.evaluate(measureRow)
  check(where, 'the row fits and is 44px or more', rest.height >= 43.5 && !rest.spills && rest.sideways <= 0, rest)

  await chart.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await settled(page)
  const plot = await chart.boundingBox()
  await page.touchscreen.tap(plot.x + plot.width * 0.62, plot.y + plot.height * 0.6)
  await noMouse(page)
  await settled(page)
  const pressed = await page.evaluate(measureRow)
  const year = /^\d{4}/.exec(await row.innerText())?.[0]
  check(where, 'a press names its year in the row', year !== undefined, await row.innerText())
  check(where, 'the row still fits', !pressed.spills, pressed)
  check(where, 'a press moves nothing', pressed.places === rest.places, [rest.places, pressed.places])

  await row.scrollIntoViewIfNeeded()
  await settled(page)
  await row.tap()
  const sheet = page.getByRole('dialog')
  await sheet.waitFor()
  await settled(page)
  const look = () =>
    sheet.evaluate(
      (sheetEl, [measure, lines]) => new Function(`return (${measure})`)()({ sheetEl, lines }),
      [measureSheet.toString(), LINES],
    )
  const heading = sheet.getByRole('heading', { level: 2 })
  check(where, 'the sheet is headed with the year pressed', (await heading.innerText()) === year, year)
  check(where, 'two lines are marked as hidden', (await sheet.getByText('Hidden on the chart').count()) === 2, null)
  const first = await look()
  check(where, `the sheet in ${year}`, first.wrong.length === 0, first.wrong)

  // Every year from the first to the last, with the arrows where they were.
  const press = (name) => sheet.getByRole('button', { name }).evaluate((el) => el.click())
  while ((await sheet.getByRole('button', { name: 'Previous year' }).getAttribute('aria-disabled')) === 'false')
    await press('Previous year')
  let years = 1
  for (;;) {
    const now = await look()
    const name = await heading.innerText()
    check(where, `the sheet in ${name}`, now.wrong.length === 0, now.wrong)
    check(where, `the controls stay in ${name}`, now.controls === first.controls, [first.controls, now.controls])
    if ((await sheet.getByRole('button', { name: 'Next year' }).getAttribute('aria-disabled')) === 'true') break
    await press('Next year')
    years += 1
  }
  check(where, 'every year of the chart is there', years > 30, years)
  await sheet.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await settled(page)
  const end = await look()
  check(where, 'the year and the controls stay in view at the end of the sheet', end.wrong.length === 0, end.wrong)
  await sheet.getByRole('button', { name: 'Close' }).tap()
  await noMouse(page)
  await sheet.waitFor({ state: 'detached' })
  await settled(page)
  const after = await page.evaluate(measureRow)
  check(where, 'the year is still pressed', (await row.innerText()).startsWith(year), await row.innerText())
  check(where, 'nothing moved', after.places === rest.places, [rest.places, after.places])
  check(where, 'the focus is on the row', await row.evaluate((el) => el === document.activeElement), null)

  // The chart from under the header to low on the screen: the card may be anywhere but over the row.
  const seen = { above: 0, below: 0 }
  for (let top = -40; top <= screen[1] - 200; top += 20) {
    await chart.evaluate((el, to) => window.scrollBy(0, el.getBoundingClientRect().top - to), top)
    await settled(page)
    const { side, over, cut, wanted } = await chart.evaluate(measureCard)
    if (side) seen[side] += 1
    check(where, `the card with the chart at ${top}px`, !over && !cut && (side !== null || !wanted), {
      side,
      over,
      cut,
      wanted,
    })
  }
  check(where, 'a card was there to measure, above the chart', seen.above > 0, seen)
  // A short screen with large text has no room under the row while the chart is on it.
  const tall = screen[1] > 700
  check(where, 'and under the row', seen.below > 0 || !tall, seen)
  await context.close()
}

/** The row and the sheet without a finger. Tab stops at buttons in Playwright's WebKit as in Chromium. */
async function checkKeyboard(
  browser,
  engine,
) {
  const where = `${engine} by keyboard`
  const { context, page, row, chart } = await openGoals(browser, [393, 852], 16, 'light')
  await chart.focus()
  await page.keyboard.press('Home')
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight')
  const isOn = () => row.evaluate((el) => el === document.activeElement)
  const key = engine === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  for (let i = 0; i < 8 && !(await isOn()); i++) await page.keyboard.press(key)
  check(where, 'Tab reaches the row', await isOn(), null)
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog')
  await sheet.waitFor()
  const next = sheet.getByRole('button', { name: 'Next year' })
  await next.focus()
  await page.keyboard.press('Enter')
  await settled(page)
  check(where, 'the arrow keeps the focus', await next.evaluate((el) => el === document.activeElement), null)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await settled(page)
  check(where, 'Escape gives the focus back to the row', await isOn(), null)
  await context.close()
}

async function checkEngine(engine) {
  const browser = await launchOnDay(LAUNCH[engine])
  const before = checks
  try {
    // A few at a time: each has a page of its own.
    for (const textSize of TEXT_SIZES)
      for (const scheme of SCHEMES)
        await Promise.all(SCREENS.map((screen) => checkScreen(browser, engine, screen, textSize, scheme)))
    await checkKeyboard(browser, engine)
  } finally {
    await browser.close()
  }
  console.log(`  ${engine}: ${checks - before} checks`)
}

if (await answers()) {
  console.error(`Something already answers on ${BASE}. Set CAPTURE_PORT to a free port.`)
  process.exit(1)
}
const dev = startDev()
try {
  await waitForServer()
  for (const engine of ENGINES) await checkEngine(engine)
} finally {
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    /* already exited */
  }
}
console.log(failures.length ? `\n${failures.length} failed` : '\nAll good')
process.exit(failures.length ? 1 : 0)
