#!/usr/bin/env node
/**
 * Playwright check of the chips above the Goals plan chart on a phone, in Chromium and WebKit. The demo plan is given
 * six scenarios, once with everyday names and once with long ones, which with the plan from today makes seven lines,
 * and the page is measured at 320, 375, 393 and 430px, at 100, 125 and 150% text, light and dark, with every line shown
 * and with all but one hidden:
 *
 * - every line has a chip with its whole name and a whole figure on one line, inside the chip and the screen, clear of
 *   the others, and no word of an everyday name is split;
 * - a chip is at least 44px each way, its words are 4.5:1 on what is behind them, and a hidden one has a struck name and eye;
 * - nothing makes the page scroll sideways, and the whole plot can be brought on screen under the chips.
 *
 * Then a tap in the middle of each chip hides its line and a second one shows it, and neither moves the page, the chips
 * or the chart, nor reads a year on it; the title says so while the plan itself is hidden. In Chromium a finger that
 * starts on a chip scrolls the page and hides nothing, and Tab goes through the chips in order and then to the chart.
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
const WIDTHS = [320, 375, 393, 430]
const TEXT_SIZES = [16, 20, 24]
const HEIGHT = 852

const EVERYDAY = ['Keep renting', 'Buy in year 10', 'Move abroad', 'Buy in year 5', 'Own business', 'With a friend']
const LONG = [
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

function report(
  what,
  wrong,
) {
  checks += 1
  if (wrong.length === 0) return
  console.log(`  FAIL ${what}: ${wrong.join('; ')}`)
  failures.push(`${what}: ${wrong.join('; ')}`)
}

/** Invented plans: one ends early, one starts late, one starts first and runs longest, half of them buy. */
function scenarios(names) {
  return names.map((name, i) => ({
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

async function openGoals(
  browser,
  names,
) {
  const context = await browser.newContext({
    viewport: { width: 393, height: HEIGHT },
    hasTouch: true,
    locale: 'en-GB',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
  await page.route('**/fixtures/demo-goal-scenarios.json*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `export default ${JSON.stringify({ scenarios: scenarios(names) })}`,
    }),
  )
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 30000 })
  await openingGone(page)
  for (const tab of await page.locator('button:has-text("Goals")').all()) {
    if (await tab.isVisible()) {
      await tab.click()
      break
    }
  }
  await page.locator('[data-line-chips]').waitFor({ timeout: 15000 })
  return { context, page }
}

/** Two frames, so what a change of size sets off has been laid out. */
const settled = (page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))),
  )

/** Runs in the page: what is wrong with the chips as they are drawn. */
function measureChips({ lines, wholeWords }) {
  const wrong = []
  const grid = document.querySelector('[data-line-chips]')
  const chips = [...grid.querySelectorAll('button')]
  const box = (el) => el.getBoundingClientRect()
  const say = (chip) => `"${chip.textContent.trim().slice(0, 22)}"`

  const parse = (colour) => {
    const [r, g, b, a = 1] = colour.match(/[\d.]+/g).map(Number)
    return colour.startsWith('color(') ? [r * 255, g * 255, b * 255, a] : [r, g, b, a]
  }
  const over = (
    [r, g, b, a],
    [R, G, B],
  ) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)]
  const behind = (el) => {
    const layers = []
    for (let at = el; at; at = at.parentElement) layers.unshift(parse(getComputedStyle(at).backgroundColor))
    return layers.reduce((under, layer) => over(layer, under), [255, 255, 255])
  }
  const light = (colour) => {
    const [r, g, b] = colour.map((c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (
    colour,
    under,
  ) => {
    const [a, b] = [light(over(parse(colour), under)), light(under)]
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }

  if (chips.length !== lines) wrong.push(`${chips.length} chips for ${lines} lines`)
  for (const chip of chips) {
    const at = box(chip)
    if (at.height < 43.5 || at.width < 43.5) wrong.push(`${say(chip)} is ${at.width}x${at.height}px`)
    if (at.left < -0.5 || at.right > innerWidth + 0.5) wrong.push(`${say(chip)} runs off the screen`)
    const under = behind(chip)
    const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const r of range.getClientRects())
        if (r.left < at.left - 0.5 || r.right > at.right + 0.5 || r.top < at.top - 0.5 || r.bottom > at.bottom + 0.5)
          wrong.push(`${say(chip)}: "${node.textContent.slice(0, 16)}" runs out of its chip`)
      const ratio = contrast(getComputedStyle(node.parentElement).color, under)
      if (ratio < 4.5) wrong.push(`${say(chip)}: "${node.textContent.slice(0, 16)}" is ${ratio.toFixed(2)}:1`)
      if (!wholeWords && node.parentElement.matches('[class*="name"]')) continue
      for (const word of node.textContent.matchAll(/\S+/g)) {
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)))
        if (tops.size > 1) wrong.push(`${say(chip)}: "${word[0]}" is split`)
      }
    }
    if (chip.getAttribute('aria-checked') === 'true') {
      const figure = chip.querySelector('[class*="figure"]:not([class*="Line"])')
      if (!/\d/.test(figure?.textContent ?? '')) wrong.push(`${say(chip)} has no figure`)
      else if (figure.getClientRects().length > 1) wrong.push(`${say(chip)}: its figure is on two lines`)
    } else {
      const struck = getComputedStyle(chip.querySelector('[class*="name"]')).textDecorationLine === 'line-through'
      if (!struck || !chip.querySelector('svg')) wrong.push(`${say(chip)} looks hidden by its colour alone`)
      if (!/Hidden$/.test(chip.textContent)) wrong.push(`${say(chip)} does not say it is hidden`)
    }
  }
  chips.forEach((a, i) => {
    for (const b of chips.slice(i + 1)) {
      const [p, q] = [box(a), box(b)]
      if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5)
        wrong.push(`${say(a)} lies over ${say(b)}`)
    }
  })
  const wide = document.documentElement.scrollWidth - innerWidth
  if (wide > 0) wrong.push(`the page scrolls ${wide}px sideways`)
  return wrong
}

/** Runs in the page: brings the plot under what is pinned at the top, and says what of it is then off the screen. */
function plotReachable() {
  const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  const from = scrollY
  svg.scrollIntoView({ block: 'center' })
  const at = svg.getBoundingClientRect()
  const top = document.querySelector('header').getBoundingClientRect().bottom
  const bar = document.querySelector('[class*="bottomBar"]')
  const bottom = bar?.getBoundingClientRect().height > 0 ? bar.getBoundingClientRect().top : innerHeight
  scrollTo(0, from)
  return at.top >= top - 0.5 && at.bottom <= bottom + 0.5
    ? []
    : [`the plot (${at.top} to ${at.bottom}) cannot be read whole between ${top} and ${bottom}`]
}

/** Runs in the page: what a tap on a chip must leave alone. */
function places() {
  const at = (el) => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return [x, y, width, height].map((n) => Math.round(n * 2) / 2)
  }
  const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  return {
    scroll: scrollY,
    chart: at(svg),
    chips: [...document.querySelectorAll('[data-line-chips] button')].map(at),
    checked: [...document.querySelectorAll('[data-line-chips] button')].map((c) => c.getAttribute('aria-checked')),
    pressed: svg.querySelector('line[class*="crosshair"]') !== null,
    title: svg.closest('[class*="chartCard"]').querySelector('h3').textContent,
  }
}

async function tapThrough(
  page,
  what,
) {
  const chips = page.locator('[data-line-chips] button')
  const before = await page.evaluate(places)
  for (let i = 0; i < LINES; i++) {
    const wrong = []
    const name = (await chips.nth(i).textContent()).slice(0, 22)
    for (const checked of ['false', 'true']) {
      await chips.nth(i).scrollIntoViewIfNeeded()
      const start = await page.evaluate(places)
      await chips.nth(i).tap()
      await settled(page)
      const now = await page.evaluate(places)
      if (now.checked[i] !== checked) wrong.push(`one tap leaves it ${now.checked[i]}`)
      if (now.checked.some((c, j) => j !== i && c !== 'true')) wrong.push('another line went with it')
      if (now.scroll !== start.scroll) wrong.push(`the page scrolled ${now.scroll - start.scroll}px`)
      if (JSON.stringify(now.chart) !== JSON.stringify(start.chart)) wrong.push(`the chart moved to ${now.chart}`)
      if (JSON.stringify(now.chips.map((c) => c.slice(0, 2))) !== JSON.stringify(start.chips.map((c) => c.slice(0, 2))))
        wrong.push('the chips moved')
      if (now.pressed) wrong.push('the chart reads a year')
      // The open plan is the last but one, before the plan from today.
      const says = now.title.endsWith('is hidden on the chart')
      if (says !== (i === LINES - 2 && checked === 'false')) wrong.push(`the title says "${now.title}"`)
    }
    report(`${what}, tap on "${name}"`, wrong)
  }
  const after = await page.evaluate(places)
  if (JSON.stringify({ ...after, scroll: 0 }.checked) !== JSON.stringify(before.checked))
    report(`${what}, taps`, ['a line stayed hidden'])
}

/** A real finger, which only Chromium lets a script move: a scroll that starts on a chip is a scroll. */
async function dragFromChip(
  page,
  what,
) {
  await page.evaluate(() => scrollTo(0, 0))
  const chip = await page.locator('[data-line-chips] button').nth(2).boundingBox()
  const client = await page.context().newCDPSession(page)
  const x = chip.x + chip.width / 2
  const from = chip.y + chip.height / 2
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] })
  for (let i = 1; i <= 12; i++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from - i * 14 }] })
    await page.waitForTimeout(16)
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(400)
  const now = await page.evaluate(places)
  const wrong = []
  if (now.scroll < 80) wrong.push(`the page scrolled ${now.scroll}px`)
  if (now.checked.includes('false')) wrong.push('it hid a line')
  report(`${what}, a drag that starts on a chip`, wrong)
}

/** Tab in Chromium only: whether Safari's stops at a button is the reader's own setting. */
async function tabThrough(
  page,
  what,
) {
  await page.evaluate(() => {
    scrollTo(0, 0)
    document.querySelector('[data-line-chips] button').focus()
  })
  const wrong = []
  for (let i = 0; i < LINES; i++) {
    const at = await page.evaluate(() =>
      [...document.querySelectorAll('[data-line-chips] button')].indexOf(document.activeElement),
    )
    if (at !== i) wrong.push(`stop ${i} is chip ${at}`)
    await page.keyboard.press('Space')
    const state = () => page.evaluate(() => document.activeElement.getAttribute('aria-checked'))
    if ((await state()) !== 'false') wrong.push(`Space leaves chip ${i} ${await state()}`)
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
  }
  const past = await page.evaluate(
    () =>
      !document.activeElement.closest('[data-line-chips]') &&
      document.activeElement.closest('[class*="chartCard"]') !== null,
  )
  if (!past) wrong.push('Tab from the last chip does not go on into the chart')
  report(`${what}, Tab`, wrong)
}

async function checkNames(
  engine,
  browser,
  [kind, names],
) {
  const { context, page } = await openGoals(browser, names)
  const chips = page.locator('[data-line-chips] button')
  const measure = () => page.evaluate(measureChips, { lines: LINES, wholeWords: kind === 'everyday names' })
  try {
    // Every size and theme with all lines shown, then again with all but one hidden.
    for (const hidden of [false, true]) {
      if (hidden) for (let i = 1; i < LINES; i++) await chips.nth(i).tap()
      for (const width of WIDTHS)
        for (const size of TEXT_SIZES) {
          await page.setViewportSize({ width, height: HEIGHT })
          await page.evaluate((px) => (document.documentElement.style.fontSize = `${px}px`), size)
          for (const colorScheme of ['light', 'dark']) {
            await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
            await settled(page)
            const what = `${engine} ${width}px, ${size}px text, ${colorScheme}, ${kind}${hidden ? ', all but one hidden' : ''}`
            report(what, [...(await measure()), ...(await page.evaluate(plotReachable))])
          }
        }
      if (hidden) for (let i = 1; i < LINES; i++) await chips.nth(i).tap()
    }
    for (const [width, size] of [
      [320, 24],
      [393, 16],
    ]) {
      await page.setViewportSize({ width, height: HEIGHT })
      await page.evaluate((px) => (document.documentElement.style.fontSize = `${px}px`), size)
      await settled(page)
      const what = `${engine} ${width}px, ${size}px text, ${kind}`
      await tapThrough(page, what)
      if (engine === 'chromium') {
        await dragFromChip(page, what)
        await tabThrough(page, what)
      }
    }
  } finally {
    await context.close()
  }
}

if (await answers()) {
  console.error(`Something already answers on ${BASE}. Set CAPTURE_PORT to a free port.`)
  process.exit(1)
}
const dev = startDev()
try {
  await waitForServer()
  for (const engine of ENGINES) {
    const browser = await launchOnDay(LAUNCH[engine])
    const from = checks
    try {
      await Promise.all(
        [
          ['everyday names', EVERYDAY],
          ['long names', LONG],
        ].map((names) => checkNames(engine, browser, names)),
      )
    } finally {
      await browser.close()
    }
    console.log(`${engine}: ${checks - from} checks`)
  }
} finally {
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    /* already exited */
  }
}
console.log(failures.length ? `\n${failures.length} of ${checks} failed` : `\nAll ${checks} good`)
process.exit(failures.length ? 1 : 0)
