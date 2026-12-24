#!/usr/bin/env node
/**
 * Playwright check of a chart's tooltip on a phone, in Chromium and WebKit: no row's text lies over another's.
 *
 * Safari once drew every wrapped name of the Goals tooltip half over the row above, because it sized a row as if its
 * name were on one line, and a name with no spaces ran over its own figure in both engines. So the demo plan is given
 * six scenarios with names long enough to wrap two to eight times, one of them a single word, starting on different
 * days so some figures read "(ended ...)", and the Goals chart is pressed near its end at 320, 375 and 430px, at the
 * usual text size and larger. Each time every row's name and figure must lie inside the row and apart, no row may reach
 * into the next, at least one name must have wrapped (or the check measured nothing), and a panel that is shown must be
 * on screen. The plan chart hides a card that does not fit above it, so a check of hidden cards alone would prove
 * little: where the card fits above the chart it must be shown, and each engine must show it at least once.
 *
 * Larger text is the page's root size turned up, which is what the app's sizes are counted in; WebKit has no switch
 * for the browser's own text size.
 *
 * By hand, and in `verify-goals-browser.yml`. Starts its own dev server on CAPTURE_PORT (5173 unless set), with
 * DOCS_CAPTURE=1 so it has the demo data and nothing real. ENGINES picks the browsers (both unless set). Exits 1 and
 * says what was measured if anything fails.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { openingGone } from './openingGone.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }

const WIDTHS = [320, 375, 430]
const TEXT_SIZES = [16, 20, 24]
const NAMES = [
  'Keep renting and invest everything until sixty',
  'Buy a flat in year 10 and keep investing (a quarter down, 25-year loan)',
  'Take_a_sabbatical_year_then_invest_twice_as_much',
  'Move to the coast in year 10 and buy a smaller place (30% down)',
  'Start a business in year 3 and invest what it earns after year 8',
  'Buy a house with a friend in year 10 and split every cost (20% down)',
]

const failures = []

/** The demo plan with six long-named scenarios; one starts earlier and runs longer, so the rest have ended by its end. */
function scenarios() {
  return NAMES.map((name, i) => ({
    name,
    sortOrder: i,
    startInvestedCents: 30_000_000,
    monthlyContributionCents: 100_000 + i * 20_000,
    expectedRealReturn: 0.07,
    horizonYears: i === 4 ? 32 : 30,
    planStartDate: i === 4 ? '2025-03-01' : '2026-07-01',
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
}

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

/**
 * Runs in the page: what is wrong with the open tooltip's rows. A panel kept hidden below the chart is laid out all the
 * same. A part is measured by its text, not its box, since text that cannot break runs out of a box that keeps its size.
 */
function measureRows() {
  const laidOut = [...document.querySelectorAll('[role="tooltip"]')].filter((t) => t.getBoundingClientRect().height > 0)
  const tip = laidOut.find((t) => getComputedStyle(t).visibility === 'visible') ?? laidOut[0]
  if (!tip) return { wrong: ['no tooltip opened'], squeezed: [], rows: 0, wrapped: 0 }
  const text = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect()
  }
  const wrong = []
  const squeezed = []
  const rows = [...tip.querySelectorAll('li')].map((li) => ({
    row: li.getBoundingClientRect(),
    parts: [...li.children].map(text),
    column: li.firstElementChild.getBoundingClientRect().width,
    fontSize: parseFloat(getComputedStyle(li).fontSize),
    lineHeight: parseFloat(getComputedStyle(li).lineHeight),
    name: li.textContent.slice(0, 24),
  }))
  rows.forEach(({ row, parts, column, fontSize, name }, i) => {
    for (const part of parts) {
      if (part.top < row.top - 0.5 || part.bottom > row.bottom + 0.5)
        wrong.push(`"${name}" runs from ${part.top} to ${part.bottom}, out of its row (${row.top} to ${row.bottom})`)
    }
    // A figure that never wraps can be wider than a narrow row at large text, and leave its name no room at all
    // (two letters and the swatch, here). How such a row should be laid out is a design question, not this check's,
    // so it is reported and not measured sideways.
    if (column < fontSize * 3) {
      squeezed.push(`"${name}": its figure leaves the name ${column.toFixed(0)}px`)
      return
    }
    for (const part of parts) {
      if (part.left < row.left - 0.5 || part.right > row.right + 0.5)
        wrong.push(`"${name}" runs from x ${part.left} to ${part.right}, out of its row (${row.left} to ${row.right})`)
    }
    const [label, value] = parts
    if (label && value && label.right > value.left + 0.5)
      wrong.push(`"${name}" runs ${label.right - value.left}px over its figure`)
    const next = rows[i + 1]
    if (next && row.bottom > next.row.top + 0.5)
      wrong.push(`"${name}" reaches ${row.bottom - next.row.top}px into the next row`)
  })
  const visible = getComputedStyle(tip).visibility === 'visible'
  const box = tip.getBoundingClientRect()
  if (visible && (box.top < -0.5 || box.bottom > innerHeight + 0.5))
    wrong.push(`the panel runs from ${box.top} to ${box.bottom}`)
  // The room between the app's header and the chart, against the card's whole height and a little to spare.
  const roomAbove =
    tip.parentElement.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom
  const need = tip.scrollHeight + 12
  if (!visible && need <= roomAbove)
    wrong.push(`the card fits above the chart (${need} of ${roomAbove}px) but is hidden`)
  const wrapped = rows.filter(({ parts, lineHeight }) => parts[0].height > lineHeight * 1.5).length
  return { wrong, squeezed, rows: rows.length, wrapped, visible }
}

async function checkEngine(engine) {
  const browser = await LAUNCH[engine].launch()
  let shown = 0
  try {
    for (const textSize of TEXT_SIZES) {
      const context = await browser.newContext({
        viewport: { width: 375, height: 812 },
        hasTouch: true,
        locale: 'en-GB',
      })
      const page = await context.newPage()
      page.on('pageerror', (e) => failures.push(`${engine}: page error: ${e.message}`))
      await page.route('**/fixtures/demo-goal-scenarios.json*', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `export default ${JSON.stringify({ scenarios: scenarios() })}`,
        }),
      )
      await page.goto(`${BASE}/`)
      await page.waitForSelector('text=Recent activity', { timeout: 30000 })
      await openingGone(page)
      await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), textSize)
      for (const tab of await page.getByRole('button', { name: 'Goals', exact: true }).all()) {
        if (await tab.isVisible()) await tab.click()
      }
      const chart = page.locator('main svg[aria-label^="Invested portfolio projection"]').first()
      await chart.waitFor({ timeout: 15000 })
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 812 })
        // Low on the screen, so the panel has the room above the chart that it opens into.
        await chart.evaluate((svg) => window.scrollBy(0, svg.getBoundingClientRect().bottom - (innerHeight - 130)))
        const box = await chart.boundingBox()
        await page.touchscreen.tap(box.x + box.width * 0.93, box.y + box.height * 0.5)
        await page.waitForTimeout(300)
        const { wrong, squeezed, rows, wrapped, visible } = await page.evaluate(measureRows)
        if (rows < NAMES.length) wrong.push(`only ${rows} rows`)
        if (!wrapped) wrong.push('no name wrapped, so nothing was measured')
        if (visible) shown += 1
        const where = `${engine} ${width}px, ${textSize}px text`
        console.log(
          `  ${wrong.length ? 'FAIL' : 'ok  '} ${where}: ${rows} rows, ${wrapped} wrapped, ${visible ? 'shown' : 'kept hidden'}`,
        )
        for (const problem of wrong.slice(0, 4)) console.log(`         ${problem}`)
        if (squeezed.length) console.log(`         not measured sideways: ${squeezed.join('; ')}`)
        failures.push(...wrong.map((problem) => `${where}: ${problem}`))
      }
      await context.close()
    }
    if (!shown) failures.push(`${engine}: no card was shown in any case`)
  } finally {
    await browser.close()
  }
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
