#!/usr/bin/env node
/**
 * Playwright check of the Goals plan chart on a phone, in Chromium and WebKit: a press shows no card, writes the year on
 * its line, the list under the chart reads that year with its rows apart, and the scenarios' chips above it stay as they
 * were.
 *
 * The chart once had a card over the page, and Safari drew every wrapped name in it half over the row above; the card
 * only repeated the list under the chart, so a phone now has none. The demo plan is given six scenarios with names long
 * enough to wrap two to eight times, one of them a single word, starting on different days so some figures read
 * "(ended ...)", and the chart is pressed at its first year and its last at 320, 375, 393 and 430px, at the usual text size
 * and larger. Each time no card may be laid out; the year must be written on the line pressed, whole inside the chart
 * and below what is above it, and be the year the list is headed with and the year a screen reader is told; every
 * list row's name and figure must lie inside the row and apart, no row may reach into the next, and at least one name
 * must have wrapped (or the check measured nothing). There must be a chip above the chart for every scenario, reading
 * what it read before the press, its name and figure inside it and the name above the figure, no chip into the next,
 * and the row ending above the chart. At the last year some figure must say when its line ended. On a
 * wide screen the chart is hovered too, and must show neither a card nor the year on its line, as before. In Chromium
 * the page is also dragged up to the list after each press of the last year, and the year must stay.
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
/** Long enough for the screen reader's line, which waits for the year to settle. */
const SETTLE_MS = 800

const WIDTHS = [320, 375, 393, 430]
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
 * Runs in the page: what is wrong with what a press on the chart shows. A part of a row is measured by its text, not
 * its box, since text that cannot break runs out of a box that keeps its size.
 */
function measurePress() {
  const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  const wrap = svg.parentElement
  const card = svg.closest('[class*="chartCard"]')
  const wrong = []
  const squeezed = []
  const box = (el) => el.getBoundingClientRect()
  const text = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect()
  }
  if ([...document.querySelectorAll('[role="tooltip"]')].some((t) => box(t).height > 0))
    wrong.push('a card is laid out')
  const label = wrap.querySelector('[class*="yearOnLine"]')
  const line = svg.querySelector('line[class*="crosshair"]')
  const heading = card.querySelector('[class*="yearHeader"]')
  const year = label?.textContent ?? null
  if (!label || !line) wrong.push('no year is written on the line pressed')
  else {
    const at = box(label)
    const chart = box(svg)
    const lineX = box(line).left
    if (at.left < chart.left - 0.5 || at.right > chart.right + 0.5 || at.left < 0 || at.right > innerWidth)
      wrong.push(`the year runs from x ${at.left} to ${at.right}, out of the chart (${chart.left} to ${chart.right})`)
    if (lineX < at.left || lineX > at.right)
      wrong.push(`the year (${at.left} to ${at.right}) is off its line at ${lineX}`)
    if (Math.abs(at.bottom - box(line).top) > 1) wrong.push(`the year ends at ${at.bottom}, not on the line's top`)
    const above = wrap.previousElementSibling
    if (above && at.top < box(above).bottom - 0.5)
      wrong.push(`the year reaches ${box(above).bottom - at.top}px over the text above the chart`)
  }
  if (heading?.textContent !== year) wrong.push(`the list is headed "${heading?.textContent}", not "${year}"`)
  // The heading shares a line with the button that clears the year; the rows are under that line.
  const list = (heading?.closest('[class*="readStack"]') ?? heading?.parentElement)?.querySelector('ul')
  const rows = [...(list?.querySelectorAll('li') ?? [])].map((li) => {
    const row = li.firstElementChild?.tagName === 'BUTTON' ? li.firstElementChild : li
    const [label, value] = [...row.children].slice(1)
    return {
      row: box(row),
      parts: [label, value].map(text),
      column: box(label).width,
      fontSize: parseFloat(getComputedStyle(label).fontSize),
      lineHeight: parseFloat(getComputedStyle(label).lineHeight),
      name: li.textContent.slice(0, 24),
      ended: value.textContent.includes('(ended'),
    }
  })
  rows.forEach(({ row, parts, column, fontSize, name }, i) => {
    for (const part of parts) {
      if (part.top < row.top - 0.5 || part.bottom > row.bottom + 0.5)
        wrong.push(`"${name}" runs from ${part.top} to ${part.bottom}, out of its row (${row.top} to ${row.bottom})`)
    }
    // A figure that never wraps can be wider than a narrow row at large text, and leave its name little room. How
    // such a row should be laid out is a design question, not this check's, so it is reported and not measured sideways.
    if (column < fontSize * 3) {
      squeezed.push(`"${name}": its figure leaves the name ${column.toFixed(0)}px`)
      return
    }
    for (const part of parts) {
      if (part.left < row.left - 0.5 || part.right > row.right + 0.5)
        wrong.push(`"${name}" runs from x ${part.left} to ${part.right}, out of its row (${row.left} to ${row.right})`)
    }
    const [name_, value] = parts
    // Beside its name, or under it where the row is too narrow for both (large text on a narrow phone).
    if (name_.right > value.left + 0.5 && value.top < name_.bottom - 0.5)
      wrong.push(`"${name}" runs ${name_.right - value.left}px over its figure`)
    const next = rows[i + 1]
    if (next && row.bottom > next.row.top + 0.5)
      wrong.push(`"${name}" reaches ${row.bottom - next.row.top}px into the next row`)
  })
  const wrapped = rows.filter(({ parts, lineHeight }) => parts[0].height > lineHeight * 1.5).length
  const told = card.querySelector('[role="status"]')?.textContent ?? ''
  if (year && !told.startsWith(`${year}.`))
    wrong.push(`a screen reader is told "${told.slice(0, 40)}", not the year ${year}`)
  /**
   * The scenarios' chips above the chart. Each name and figure inside its chip,
   * the name above the figure, no chip into the next, the row ending above the chart. Says what each chip reads, which a
   * press must not change: a phone's chips stay on where each plan ends, and the list reads the year.
   */
  function measureChips(
    card,
    svg,
    wrong,
  ) {
    const box = (el) => el.getBoundingClientRect()
    const text = (el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getBoundingClientRect()
    }
    const strip = card.querySelector('[role="tablist"][aria-label="Scenarios"]')
    if (!strip) {
      wrong.push('there are no chips above the chart')
      return []
    }
    if (box(strip).bottom > box(svg).top + 0.5)
      wrong.push(`the chips end at ${box(strip).bottom}, over the chart at ${box(svg).top}`)
    const chips = [...strip.querySelectorAll('[role="tab"]')].map((tab) => {
      // The name itself, not the stack that holds it and a later scenario's start under it.
      const name = tab.querySelector('[class*="chipName"]:not([class*="chipNameStack"])')
      const value = tab.querySelector('[class*="chipValue"]')
      // The name is cut where it is too long, so its box is what is drawn; the figure is never cut, so its text is.
      return { chip: box(tab.parentElement), name: box(name), value: text(value), label: tab.textContent.slice(0, 24) }
    })
    chips.forEach(({ chip, name, value, label }, i) => {
      for (const part of value.width > 0 ? [name, value] : [name]) {
        if (part.top < chip.top - 0.5 || part.bottom > chip.bottom + 0.5)
          wrong.push(
            `chip "${label}" runs from ${part.top} to ${part.bottom}, out of it (${chip.top} to ${chip.bottom})`,
          )
        if (part.left < chip.left - 0.5 || part.right > chip.right + 0.5)
          wrong.push(
            `chip "${label}" runs from x ${part.left} to ${part.right}, out of it (${chip.left} to ${chip.right})`,
          )
      }
      if (value.width > 0 && name.bottom > value.top + 0.5)
        wrong.push(`chip "${label}" has its name ${name.bottom - value.top}px over its figure`)
      const next = chips[i + 1]
      if (next && chip.right > next.chip.left + 0.5)
        wrong.push(`chip "${label}" reaches ${chip.right - next.chip.left}px into the next chip`)
    })
    return [...strip.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)
  }
  const chips = measureChips(card, svg, wrong)
  return { wrong, squeezed, year, rows: rows.length, wrapped, ended: rows.filter((r) => r.ended).length, chips }
}

/** Runs in the page: what each scenario chip above the chart reads. */
function chipTexts() {
  const strip = document.querySelector('main [role="tablist"][aria-label="Scenarios"]')
  return [...(strip?.querySelectorAll('[role="tab"]') ?? [])].map((tab) => tab.textContent)
}

/** Runs in the page, on a wide screen: what a hover shows that it did not before. */
function measureHover() {
  const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  const wrong = []
  if ([...document.querySelectorAll('[role="tooltip"]')].some((t) => t.getBoundingClientRect().height > 0))
    wrong.push('a card is laid out')
  if (svg.parentElement.querySelector('[class*="yearOnLine"]')) wrong.push('the year is written on the line')
  if (!svg.querySelector('line[class*="crosshair"]')) wrong.push('the hover reached no year')
  return wrong
}

async function openGoals(
  browser,
  viewport,
  textSize,
) {
  const context = await browser.newContext({ viewport, hasTouch: viewport.width < 720, locale: 'en-GB' })
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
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
  return { context, page, chart }
}

/** Presses the chart's first year and its last at each width, and says what each press showed. */
async function checkPhone(
  engine,
  browser,
  textSize,
) {
  const { context, page, chart } = await openGoals(browser, { width: 375, height: 812 }, textSize)
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 812 })
    // Low on the screen, as it is when the list under it is mostly out of view: the case the card was for.
    await chart.evaluate((svg) => window.scrollBy(0, svg.getBoundingClientRect().bottom - (innerHeight - 130)))
    const box = await chart.boundingBox()
    // The plot starts 56px in and ends 16px short of the right edge (`PAD` in linearChartGeometry.ts).
    for (const [end, x] of [
      ['first', box.x + 57],
      ['last', box.x + box.width - 1],
    ]) {
      const resting = await page.evaluate(chipTexts)
      await page.touchscreen.tap(x, box.y + box.height * 0.5)
      await page.waitForTimeout(SETTLE_MS)
      const { wrong, squeezed, year, rows, wrapped, ended, chips } = await page.evaluate(measurePress)
      if (rows < NAMES.length) wrong.push(`only ${rows} rows in the list`)
      if (chips.length < NAMES.length) wrong.push(`only ${chips.length} chips above the chart`)
      if (resting.length && chips.join('|') !== resting.join('|')) wrong.push('a press changed what the chips say')
      if (!wrapped) wrong.push('no name wrapped, so nothing was measured')
      if (end === 'last' && !ended) wrong.push('no figure says its line has ended')
      const where = `${engine} ${width}px, ${textSize}px text, ${end} year`
      console.log(
        `  ${wrong.length ? 'FAIL' : 'ok  '} ${where}: ${year}, ${rows} rows, ${wrapped} wrapped, ${ended} ended, ${chips.length} chips`,
      )
      for (const problem of wrong.slice(0, 4)) console.log(`         ${problem}`)
      if (squeezed.length) console.log(`         not measured sideways: ${squeezed.join('; ')}`)
      failures.push(...wrong.map((problem) => `${where}: ${problem}`))
      if (engine === 'chromium' && end === 'last') {
        const after = await yearAfterDrag(page)
        const kept = after.label === year && after.heading === year
        console.log(
          `  ${kept ? 'ok  ' : 'FAIL'} ${where}, page dragged to the list: ${after.label}, list ${after.heading}`,
        )
        if (!kept)
          failures.push(`${where}: dragging the page to the list left the year ${after.label}, list ${after.heading}`)
      }
    }
  }
  await context.close()
}

/**
 * Drags the page up from just below the chart, as one does to read the list, and says what the year became: it must
 * stay. Chromium only, through its own touch input: WebKit has no way to drag a finger.
 */
async function yearAfterDrag(page) {
  const cdp = await page.context().newCDPSession(page)
  const chart = await page.locator('main svg[aria-label^="Invested portfolio projection"]').first().boundingBox()
  const from = chart.y + chart.height + 10
  const touch = (
    type,
    y,
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 100, y }] })
  await touch('touchStart', from)
  for (let y = from - 20; y >= from - 300; y -= 20) {
    await touch('touchMove', y)
    await page.waitForTimeout(16)
  }
  await touch('touchEnd')
  await page.waitForTimeout(SETTLE_MS)
  return page.evaluate(() => {
    const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
    const heading = svg.closest('[class*="chartCard"]').querySelector('[class*="yearHeader"]')
    return {
      label: svg.parentElement.querySelector('[class*="yearOnLine"]')?.textContent,
      heading: heading?.textContent,
    }
  })
}

/** Hovers the chart on a wide screen, where a phone's change must not reach. */
async function checkWide(
  engine,
  browser,
) {
  const { context, page, chart } = await openGoals(browser, { width: 1280, height: 800 }, 16)
  await chart.scrollIntoViewIfNeeded()
  const box = await chart.boundingBox()
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5)
  await page.waitForTimeout(SETTLE_MS)
  const wrong = await page.evaluate(measureHover)
  console.log(`  ${wrong.length ? 'FAIL' : 'ok  '} ${engine} 1280px, hovered: ${wrong.join('; ') || 'as before'}`)
  failures.push(...wrong.map((problem) => `${engine} 1280px: ${problem}`))
  await context.close()
}

async function checkEngine(engine) {
  const browser = await LAUNCH[engine].launch()
  try {
    for (const textSize of TEXT_SIZES) await checkPhone(engine, browser, textSize)
    await checkWide(engine, browser)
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
