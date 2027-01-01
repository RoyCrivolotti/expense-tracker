#!/usr/bin/env node
/**
 * Playwright check of the charts that run from one border of the screen to the other, on phones and tablets, in Chromium
 * and WebKit: the plan chart on Goals and the month's spending on the Dashboard. The page scrolls from them and a finger
 * reads them (`src/ui/charts/chartGesture.ts` has the rule).
 *
 * How it is drawn, at every size in DEVICES, upright and on its side, with two, four and seven plans, at the usual text
 * size, a quarter larger and half as large again, light and dark, and in Chromium with the safe areas of a phone with a
 * notch: the plot reaches both borders (or the notch), every label is whole inside it and apart from the others, its
 * words are 4.5:1 and its lines 3:1 on the page, there is no panel under the chart and there is one under what follows it, and
 * the page does not scroll sideways. From 900px wide the plan chart keeps its card and the Dashboard has none, and that is
 * checked too. On the Dashboard the month's line also ends on the Expenses figure, for each month its arrows go to.
 *
 * The Dashboard's choice of what the month is set against, a typical month or the month before, at four phone widths and
 * the three text sizes, light and dark: it is a group of two options that says which is chosen, each is whole, readable
 * and takes a finger 44px high, and it lies over nothing. Choosing draws the other line and names it over the chart and
 * in the card, changes no figure, asks the server for nothing, and is still chosen after the page is loaded again. The
 * card of a day's figures, which opens over the choice, says every word whole on the first and the last day, with the
 * longest name and a large amount too.
 *
 * A press on that card stays on it: the choice under it is not made and the card stays, by finger and by mouse, on days
 * across the chart, at widths from 320 to 899px. From 900px to 1280px there is no such chart and no choice. On two phones
 * it is checked on the first and the last day of the month too, as the card stands lower over a month in progress.
 *
 * What a finger does, at each size: swipes up from the middle and by each border, slides across, diagonals at 30, 45 and
 * 60 degrees, a flick up and one sideways, a press held 600ms, swipes that start 5 and 15px from each border, and a tap.
 * Each step of a gesture reads the page's scroll and the year picked, so one that moved both, or changed its mind, fails.
 *
 * Chromium gets real touches, through its own input, and really scrolls. Playwright cannot drag a finger in WebKit, so
 * there the chart is sent touch events: that checks which touches it takes for itself (refuses the browser) and what it
 * reads, not that Safari then scrolls. A phone or its simulator is the check of that.
 *
 * By hand, and in `verify-goals-browser.yml`. Starts its own dev server on CAPTURE_PORT (5173 unless set), with
 * DOCS_CAPTURE=1 so it has the demo data and nothing real. ENGINES picks the browsers and SCREENS the screens
 * (`goals`, `dashboard`), all unless set. Exits 1 and says what was measured if anything fails.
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
const PAGES_AT_ONCE = 4
/**
 * How long a page may take to open, and then the chart. The dev server hands out the app in over a thousand files, which
 * a busy machine has taken 45s over, so this says nothing of how fast the built app is. After 15s the app says that it
 * could not load the screen and goes on loading it (`PART_WAIT_MS` in ChunkBoundary.tsx): the wait has to be longer.
 */
const OPEN_MS = 60_000

const PHONES = [
  [320, 568],
  [375, 667],
  [375, 812],
  [390, 844],
  [393, 852],
  [430, 932],
  [360, 800],
  [412, 915],
]
const DEVICES = [...PHONES, ...PHONES.map(([w, h]) => [h, w]), [768, 1024], [820, 1180]].map(([width, height]) => ({
  width,
  height,
}))
/** Wide enough for the computer's layout, where the chart stays in its card. */
const WIDE = 900
const TEXT = [16, 20, 24]
/** What a phone keeps clear: upright, the status bar and the home indicator; on its side, the notch at either side. */
const INSETS = {
  none: { top: 0, right: 0, bottom: 0, left: 0 },
  upright: { top: 59, right: 0, bottom: 34, left: 0 },
  button: { top: 47, right: 0, bottom: 34, left: 0 },
  side: { top: 0, right: 47, bottom: 34, left: 47 },
}

const failures = []
const totals = {}
const count = (
  what,
  ok,
) => {
  totals[what] ??= { ok: 0, failed: 0 }
  totals[what][ok ? 'ok' : 'failed'] += 1
}

function plans(n) {
  return Array.from({ length: n }, (_, i) => ({
    name: i === 1 ? 'Buy a flat in year 10 and keep investing' : `Plan ${i + 1}`,
    sortOrder: i,
    startInvestedCents: 30_000_000,
    monthlyContributionCents: 100_000 + i * 20_000,
    expectedRealReturn: 0.07,
    horizonYears: 30,
    planStartDate: '2026-07-01',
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

async function waitForServer(ms = 30000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (
      await fetch(BASE).then(
        (r) => r.ok,
        () => false,
      )
    )
      return
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error('Dev server did not start')
}

/** Each screen with such a chart. `panel` is what stands on a panel under it, and `plans` how many plans it is drawn with. */
const SCREENS = {
  goals: {
    title: 'Goals',
    chart: 'main svg[aria-label^="Invested portfolio projection"]',
    // The list on a tablet; a phone has the milestones there.
    panel: 'main [class*="chartCard"] :is(ul[class*="_list_"], [role="group"][aria-label="Milestones"])',
    plans: [2, 4, 7],
    keepsChartWide: true,
  },
  dashboard: {
    title: 'Dashboard',
    chart: 'main svg[aria-label^="Spending by day"]',
    panel: 'main [class*="_others_"]',
    plans: [2],
    keepsChartWide: false,
  },
}
const NAMES = (process.env.SCREENS ?? Object.keys(SCREENS).join(',')).split(',')

/**
 * Takes the mouse off to a corner. Left where it last clicked, or where a finger last tapped anything but the chart, it is
 * over the chart once the page scrolls or is laid out anew, and WebKit then sends the chart a move nobody made: a day is
 * read and its card opens over what is to be pressed or measured, or closes as the mouse next moves off.
 */
const restMouse = (page) => page.mouse.move(2, 2)

async function openPage(
  screen,
  browser,
  viewport,
  n,
) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, locale: 'en-GB' })
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
  await page.route('**/fixtures/demo-goal-scenarios.json*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `export default ${JSON.stringify({ scenarios: plans(n) })}`,
    }),
  )
  await page.goto(`${BASE}/`, { timeout: OPEN_MS })
  await page.waitForSelector('text=Recent activity', { timeout: OPEN_MS })
  await openingGone(page, OPEN_MS)
  // The tab itself, which stays where it is. The Dashboard has an "Open Goals" too, far down, and what is still arriving
  // above it moves it: a press there has gone down on the button and come up on a card. By its text and not its name,
  // which the tabs of the rail do not have.
  await page.locator('nav button').filter({ hasText: screen.title, visible: true }).click({ timeout: OPEN_MS })
  await restMouse(page)
  if (viewport.width < WIDE || screen.keepsChartWide)
    await page
      .locator(screen.chart)
      .first()
      .waitFor({ timeout: OPEN_MS })
      .catch(async () => {
        const shown = await page.locator('main').innerText()
        throw new Error(`No chart on ${screen.title} after ${OPEN_MS / 1000}s. The page shows: ${shown.slice(0, 200)}`)
      })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(400)
  return { context, page }
}

/** Opens one page at a time, though several are measured at once: four opening together wait for each other's files. */
let opened = Promise.resolve()
function openScreen(...args) {
  const page = opened.then(() => openPage(...args))
  opened = page.catch(() => {})
  return page
}

/** Runs in the page: what is wrong with how the chart is drawn, with `inset` px kept clear at each side. */
function measureDrawing({ selector, panelSelector, wide, inset }) {
  const wrong = []
  const svg = document.querySelector(selector)
  const box = (el) => el.getBoundingClientRect()
  const page = document.documentElement
  if (page.scrollWidth > page.clientWidth) wrong.push(`the page is ${page.scrollWidth - page.clientWidth}px too wide`)
  const wrap = svg.parentElement
  const edge = wrap.hasAttribute('data-chart-edge')
  if (edge === wide) wrong.push(wide ? 'the chart is not in its card' : 'the chart is not edge to edge')
  if (wide) return wrong

  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (value) => {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = value
    canvas.fillRect(0, 0, 1, 1)
    return [...canvas.getImageData(0, 0, 1, 1).data]
  }
  const luminance = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * x + 0.7152 * y + 0.0722 * z
  }
  const contrast = (
    a,
    b,
  ) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  // From border to border: the screen's, or the notch's, or the rail's where the tab bar is one.
  const rail = [...document.querySelectorAll('aside')].map(box).find((b) => b.width > 0 && b.left <= 0.5)
  const from = rail ? rail.right : inset
  const to = innerWidth - inset
  const plot = box(svg)
  if (Math.abs(plot.left - from) > 1 || Math.abs(plot.right - to) > 1)
    wrong.push(`the chart runs from ${plot.left} to ${plot.right}, not ${from} to ${to}`)

  // On the page's own colour, with nothing between, and what follows it in a panel.
  const ground = rgb(getComputedStyle(document.documentElement).getPropertyValue('--exp-page').trim())
  for (let el = wrap; el && el.tagName !== 'MAIN'; el = el.parentElement) {
    const style = getComputedStyle(el)
    if (rgb(style.backgroundColor)[3] !== 0 || style.boxShadow !== 'none')
      wrong.push('there is a panel under the chart')
  }
  let panel = document.querySelector(panelSelector)
  while (panel && rgb(getComputedStyle(panel).backgroundColor)[3] === 0) panel = panel.parentElement
  if (!panel || contrast(rgb(getComputedStyle(panel).backgroundColor), ground) < 1.1)
    wrong.push('what is under it has no panel that stands off from the page')

  // Its words: whole, apart from each other, readable, and with a halo of the page's colour where lines run behind.
  const words = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim() && box(t).width > 0)
  if (words.filter((t) => /€/.test(t.textContent)).length < 2) wrong.push('fewer than two amounts are written')
  for (const [i, word] of words.entries()) {
    // By its letters: a box also has the room over them that an accent on a capital would take.
    const { left, right, bottom } = box(word)
    const at = { left, right, bottom, top: bottom - parseFloat(getComputedStyle(word).fontSize) * 1.05 }
    const said = `"${word.textContent}"`
    if (
      at.left < plot.left + 2 ||
      at.right > plot.right - 2 ||
      at.top < plot.top - 0.5 ||
      at.bottom > plot.bottom + 0.5
    )
      wrong.push(`${said} is cut (${at.left} to ${at.right} of ${plot.left} to ${plot.right})`)
    const style = getComputedStyle(word)
    const ratio = contrast(rgb(style.fill), ground)
    if (ratio < 4.5) wrong.push(`${said} is ${ratio.toFixed(2)}:1`)
    if (/€/.test(word.textContent) && (contrast(rgb(style.stroke), ground) > 1.01 || !parseFloat(style.strokeWidth)))
      wrong.push(`${said} has no halo in the page's colour`)
    for (const other of words.slice(i + 1)) {
      const b = box(other)
      if (at.left < b.right - 1 && at.right > b.left + 1 && at.top < b.bottom - 2 && at.bottom > b.top + 2)
        wrong.push(`${said} lies over "${other.textContent}"`)
    }
  }
  const lines = [...svg.querySelectorAll('path')].filter(
    (p) => getComputedStyle(p).fill === 'none' && parseFloat(getComputedStyle(p).strokeWidth) >= 2,
  )
  if (lines.length < 2) wrong.push(`only ${lines.length} lines were measured`)
  for (const line of lines) {
    const ratio = contrast(rgb(getComputedStyle(line).stroke), ground)
    if (ratio < 3) wrong.push(`a line is ${ratio.toFixed(2)}:1`)
  }
  return wrong
}

async function setInsets(
  cdp,
  insets,
) {
  await cdp?.send('Emulation.setSafeAreaInsetsOverride', {
    insets: Object.fromEntries(Object.entries(insets).flatMap(([side, px]) => [[side, px]])),
  })
}

/**
 * Waits for the page to change between the phone's layout and the computer's after a resize, which can take a busy
 * runner longer than the pause before a reading. One that never changes is left for the reading to fail.
 */
async function layoutFor(
  page,
  screen,
  wide,
) {
  await page
    .waitForFunction(
      ({ selector, wide, gone }) => {
        const svg = document.querySelector(selector)
        return gone ? !svg : svg?.parentElement.hasAttribute('data-chart-edge') === !wide
      },
      { selector: screen.chart, wide, gone: wide && !screen.keepsChartWide },
      { timeout: 5000 },
    )
    .catch(() => {})
}

async function checkDrawing(
  screen,
  engine,
  browser,
  n,
) {
  const { context, page } = await openScreen(screen, browser, DEVICES[0], n)
  const cdp = engine === 'chromium' ? await context.newCDPSession(page) : null
  for (const device of DEVICES) {
    const { width, height } = device
    await page.setViewportSize(device)
    await layoutFor(page, screen, width >= WIDE)
    const shapes = !cdp ? ['none'] : width > height ? ['none', 'side'] : ['none', 'button', 'upright']
    for (const shape of shapes) {
      await setInsets(cdp, INSETS[shape])
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme })
        for (const size of TEXT) {
          await page.evaluate((px) => (document.documentElement.style.fontSize = `${px}px`), size)
          await page.waitForTimeout(60)
          const gone = width >= WIDE && !screen.keepsChartWide
          if (gone) {
            const left = await page.locator(screen.chart).count()
            count(`${screen.title}, ${engine}, no chart on a wide screen`, left === 0)
            if (left)
              failures.push(`${screen.title}, ${engine} ${width}x${height}: the chart is there on a wide screen`)
            continue
          }
          const wrong = await page.evaluate(measureDrawing, {
            selector: screen.chart,
            panelSelector: screen.panel,
            wide: width >= WIDE,
            inset: INSETS[shape].left,
          })
          count(`${screen.title}, ${engine}, drawn`, wrong.length === 0)
          const where = `${screen.title}, ${engine} ${width}x${height}, ${n} plans, ${(size / 16) * 100}% text, ${colorScheme}, insets ${shape}`
          failures.push(...wrong.map((problem) => `${where}: ${problem}`))
        }
      }
    }
  }
  await context.close()
}

/** What is on the page now: how far it is scrolled, and where in the chart the picked year is, or null. */
const state = (
  page,
  chart,
) =>
  page.evaluate((selector) => {
    const mark = document.querySelector(`${selector} line[class*="crosshair"]`)
    // The dots on the picked year that are not whole on the screen.
    const cut = [...document.querySelectorAll(`${selector} line[class*="crosshair"] ~ circle`)]
      .map((dot) => dot.getBoundingClientRect())
      .filter((dot) => dot.left < 0 || dot.right > innerWidth).length
    return { cut, scroll: window.scrollY, year: mark ? Number(mark.getAttribute('x1')) : null }
  }, chart)

/** Lets go of the year, puts the chart in the middle of the screen and gives a point on it. */
async function settle(
  page,
  chart,
) {
  return page.evaluate(async (selector) => {
    const svg = document.querySelector(selector)
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
    // At rest for a while, so what the last flick set going is not taken for this gesture's.
    let at
    for (let still = 0; still < 15; still = at === window.scrollY ? still + 1 : 0) {
      at = window.scrollY
      const { top, height } = svg.getBoundingClientRect()
      window.scrollBy(0, Math.round(top + height / 2 - innerHeight / 2))
      await frame()
    }
    const { left, right, top, bottom } = svg.getBoundingClientRect()
    const x = (left + right) / 2
    // The lowest place on the chart in sight from end to end, clear of the tab bar and of the add button at the right, a
    // little up from it.
    let y = Math.min(bottom, innerHeight) - 12
    const clear = () =>
      [left + 24, x, right - 24].every((at) => [y, y - 20].every((v) => svg.contains(document.elementFromPoint(at, v))))
    while (y > top && !clear()) y -= 4
    // In its card the plot has margins, for the amounts at its left (`PAD` in linearChartGeometry.ts).
    const [first, last] = svg.parentElement.hasAttribute('data-chart-edge')
      ? [0, right - left]
      : [56, right - left - 16]
    return { left, right, y: Math.round(Math.max(y - 20, top + 10)), width: innerWidth, plot: [first, last] }
  }, chart)
}

/** A finger in Chromium: its own touch input, which scrolls the page as a finger does. */
async function chromiumFinger(page) {
  const cdp = await page.context().newCDPSession(page)
  const send = (
    type,
    points,
  ) =>
    // As broad as a thumb, 40px.
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((point) => ({ ...point, radiusX: 20, radiusY: 20 })),
    })
  return {
    down: (
      x,
      y,
    ) => send('touchStart', [{ x, y }]),
    move: (
      x,
      y,
    ) => send('touchMove', [{ x, y }]),
    up: () => send('touchEnd', []),
    scrolls: true,
  }
}

/**
 * A finger in WebKit: touch events sent to the chart. A touch that lands is sent with its first move, since a slow
 * machine could take longer between two calls than the chart waits before it calls a still finger a press.
 */
async function webkitFinger(
  page,
  chart,
) {
  let at = [0, 0]
  let waiting = []
  let refused = false
  const send = async (...types) => {
    const events = [...waiting, ...types.map((type) => [type, ...at])]
    waiting = []
    refused = await page.evaluate(
      ([selector, all]) =>
        all
          .map(([kind, x, y]) => {
            const event = new Event(kind, { bubbles: true, cancelable: true })
            const touch = { identifier: 1, clientX: x, clientY: y }
            Object.defineProperties(event, {
              changedTouches: { value: [touch] },
              touches: { value: kind === 'touchend' ? [] : [touch] },
            })
            document.querySelector(selector).dispatchEvent(event)
            return event.defaultPrevented
          })
          .at(-1),
      [chart, events],
    )
  }
  return {
    down: (
      x,
      y,
    ) => {
      at = [x, y]
      waiting = [['touchstart', x, y]]
    },
    land: () => send(),
    move: (
      x,
      y,
    ) => {
      at = [x, y]
      return send('touchmove')
    },
    up: () => send('touchend'),
    refused: () => refused,
    scrolls: false,
  }
}

const STEPS = 10

/** The gestures, each a path and what it has to come to: the page's (`scroll`), the chart's (`read`) or nobody's. */
function gestures({ left, right, y, width }) {
  const middle = Math.round((left + right) / 2)
  const up = Math.min(150, y - 8)
  const swipe = (x) => ({ from: [x, y], to: [x, y - up], want: 'scroll' })
  const angled = (
    degrees,
    want,
  ) => {
    const reach = Math.min(up / Math.sin((degrees * Math.PI) / 180), 120)
    const dx = reach * Math.cos((degrees * Math.PI) / 180)
    const dy = reach * Math.sin((degrees * Math.PI) / 180)
    return { from: [middle, y], to: [middle + dx, y - dy], want }
  }
  // The strip is the screen's: a chart that starts further in (a rail at its left) has none there.
  const strips = [5, 15].flatMap((px) => [
    ...(left < 1 ? [[`${px}px from the left border`, px, 1]] : []),
    ...(right > width - 1 ? [[`${px}px from the right border`, width - px, -1]] : []),
  ])
  // A thumb laid 10 to 30px from the border reads the end there, held or tapped, and at 40px the place beside it.
  const thumbs = ['left', 'right'].flatMap((side) => {
    if (side === 'left' ? left >= 1 : right <= width - 1) return []
    const end = side === 'left' ? 'first' : 'last'
    const press = (px) => {
      const point = [side === 'left' ? px : width - px, y]
      return { from: point, to: point, want: 'read', steps: 0 }
    }
    return [
      ...[10, 20, 25, 30].map((px) => [`a tap ${px}px from the ${side} border`, { ...press(px), at: end }]),
      [`a tap 40px from the ${side} border`, { ...press(40), notAt: end }],
      [`a press held 10px from the ${side} border`, { ...press(10), hold: 600, at: end }],
    ]
  })
  const nearLeft = Math.max(left + 1, 24)
  const nearRight = Math.min(right - 1, width - 24)
  return {
    'a swipe up from the middle': swipe(middle),
    'a swipe up by the left border': swipe(nearLeft),
    'a swipe up by the right border': swipe(nearRight),
    'a slide across': { from: [nearLeft, y], to: [Math.min(right, width - 20), y], want: 'read', ends: 'last' },
    'a slide back': { from: [nearRight, y], to: [Math.max(left, 20), y], want: 'read', ends: 'first' },
    'a diagonal at 30 degrees': angled(30, 'read'),
    'a diagonal at 45 degrees': angled(45, 'read'),
    'a diagonal at 60 degrees': angled(60, 'scroll'),
    'a flick up': { ...swipe(middle), steps: 3, pause: 0 },
    'a flick sideways': { from: [middle, y], to: [middle + 100, y - 10], want: 'read', steps: 3, pause: 0 },
    'a press held 600ms, then moved up': { from: [middle, y], to: [middle, y - up], want: 'read', hold: 600 },
    'a tap': { from: [middle, y], to: [middle, y], want: 'read', steps: 0 },
    ...Object.fromEntries(thumbs),
    ...Object.fromEntries(
      strips.flatMap(([name, x, inward]) => [
        [`a slide in ${name}`, { from: [x, y], to: [x + inward * 150, y], want: 'nothing' }],
        [`a swipe up ${name}`, { ...swipe(x), want: 'scroll' }],
      ]),
    ),
  }
}

/** Makes one gesture and says what is wrong with what it came to. */
async function perform(
  page,
  chart,
  finger,
  { from, to, want, ends, at = ends, notAt, steps = STEPS, pause = 12, hold = 0 },
  { plot: [first, last] },
) {
  const before = await state(page, chart)
  const seen = []
  let refused = false
  await finger.down(...from)
  if (hold) {
    await finger.land?.()
    await page.waitForTimeout(hold)
    const held = await state(page, chart)
    if (held.year === null) return ['nothing was read while the finger was held']
  }
  for (let i = 1; i <= steps; i++) {
    await finger.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps)
    if (pause) await page.waitForTimeout(pause)
    if (finger.refused) refused ||= finger.refused()
    if (pause) seen.push(await state(page, chart))
  }
  await finger.up()
  await page.waitForTimeout(finger.scrolls ? 180 : 40)
  seen.push(await state(page, chart))

  const wrong = []
  const scrolled = seen.map((s) => Math.abs(s.scroll - before.scroll))
  const moved = Math.max(...scrolled)
  const read = seen.some((s) => s.year !== null)
  if (want === 'read' && !read) wrong.push('nothing was read')
  if (want !== 'read' && read) wrong.push('something was read')
  if (finger.scrolls && want === 'scroll' && moved < 15) wrong.push(`the page scrolled ${moved}px`)
  if (finger.scrolls && want !== 'scroll' && moved > 0) wrong.push(`the page scrolled ${moved}px`)
  if (!finger.scrolls && steps && refused !== (want === 'read'))
    wrong.push(refused ? 'the page was held still' : 'the page was not held still')
  const end = seen.at(-1).year
  // The end's mark is drawn up to 6px in from the border, to be whole (`MARK_INSET` in linearChartGeometry.ts).
  const reached = { first: end <= first + 6.5, last: end >= last - 6.5 }
  if (at && !reached[at]) wrong.push(`it ended at ${end}, not at the ${at} year`)
  if (notAt && reached[notAt]) wrong.push(`it read the ${notAt} year`)
  if (seen.at(-1).cut) wrong.push(`${seen.at(-1).cut} dots of the year are cut by the border`)
  if (ends) {
    const years = seen.map((s) => s.year).filter((v) => v !== null)
    const onward = years.every((v, i) => i === 0 || (ends === 'last' ? v >= years[i - 1] : v <= years[i - 1]))
    if (!onward || new Set(years).size < 4) wrong.push(`the years did not follow the finger: ${years.join(', ')}`)
    const card = await page.evaluate(() =>
      [...document.querySelectorAll('[role="tooltip"]')]
        .filter((t) => getComputedStyle(t).visibility === 'visible')
        .map((t) => t.getBoundingClientRect())
        .filter((b) => b.height > 0 && (b.left < -0.5 || b.right > innerWidth + 0.5 || b.top < -0.5))
        .map((b) => `${b.left} to ${b.right}, from y ${b.top}`),
    )
    wrong.push(...card.map((c) => `the card is off the screen: ${c}`))
  }
  return wrong
}

async function checkGestures(
  screen,
  engine,
  browser,
  device,
) {
  const { context, page } = await openScreen(screen, browser, device, screen.plans.at(-1) > 4 ? 4 : screen.plans[0])
  const finger = engine === 'chromium' ? await chromiumFinger(page) : await webkitFinger(page, screen.chart)
  // On a wide screen the chart is in its card, and is read and scrolled from by the same rule.
  const names = Object.keys(gestures(await settle(page, screen.chart)))
  for (const name of names) {
    // Where to touch is asked each time: the add button leaves while the page moves, and is back over the chart after.
    const place = await settle(page, screen.chart)
    const wrong = await perform(page, screen.chart, finger, gestures(place)[name], place)
    count(`${screen.title}, ${engine}, ${name}`, wrong.length === 0)
    failures.push(...wrong.map((w) => `${screen.title}, ${engine} ${device.width}x${device.height}, ${name}: ${w}`))
  }
  await context.close()
}

/** Goes back a month at a time: the chart is of the month in the header, and its line ends on the Expenses figure. */
async function checkMonths(
  screen,
  engine,
  browser,
) {
  const { context, page } = await openScreen(screen, browser, DEVICES[1], screen.plans[0])
  const digits = (text) => text.replace(/[^\d.,]/g, '')
  for (let back = 0; back < 6; back++) {
    if (back) await page.locator('button[aria-label="Previous month"]').first().click()
    await page.waitForTimeout(300)
    const said = await page.evaluate((selector) => {
      const opening = document.querySelector(selector).closest('[class*="_opening_"]')
      return {
        header: document.querySelector('header').textContent,
        name: document.querySelector(selector).getAttribute('aria-label'),
        figure: opening.querySelector('[class*="_figure_"]').textContent,
        end: opening.querySelector('li strong').textContent,
      }
    }, screen.chart)
    const month = said.name.replace('Spending by day in ', '').slice(0, 3)
    const ok = said.header.includes(month) && digits(said.figure) === digits(said.end) && digits(said.end) !== ''
    count(`${screen.title}, ${engine}, the month in the header`, ok)
    if (!ok) failures.push(`${screen.title}, ${engine}, ${back} months back: ${JSON.stringify(said)}`)
  }
  await context.close()
}

/** Runs in the page: what is wrong with the choice of what the month is set against. */
function measureChoice(selector) {
  const wrong = []
  const box = (el) => el.getBoundingClientRect()
  const page = document.documentElement
  if (page.scrollWidth > page.clientWidth) wrong.push(`the page is ${page.scrollWidth - page.clientWidth}px too wide`)
  const opening = document.querySelector(selector).closest('[class*="_opening_"]')
  const group = opening.querySelector('[role="radiogroup"]')
  if (!group?.getAttribute('aria-label')) return ['there is no named group of options']
  const options = [...group.querySelectorAll('[role="radio"]')]
  const said = options.map((o) => `${o.textContent}${o.getAttribute('aria-checked') === 'true' ? ' (chosen)' : ''}`)
  if (options.length !== 2 || said.filter((o) => o.endsWith('(chosen)')).length !== 1)
    wrong.push(`the options are ${said.join(' and ')}`)

  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (value) => {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = value
    canvas.fillRect(0, 0, 1, 1)
    return [...canvas.getImageData(0, 0, 1, 1).data]
  }
  const luminance = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * x + 0.7152 * y + 0.0722 * z
  }
  const ground = (el) => {
    for (let at = el; at; at = at.parentElement) {
      const colour = rgb(getComputedStyle(at).backgroundColor)
      if (colour[3] === 255) return colour
    }
    return rgb(getComputedStyle(page).getPropertyValue('--exp-page').trim())
  }

  const within = box(opening)
  const others = [
    ['the figure', opening.querySelector('[class*="_figure_"]')],
    ...[...opening.querySelectorAll('[class*="_key_"] li')].map((li) => [`"${li.textContent}"`, li]),
    ['the chart', document.querySelector(selector)],
  ]
  for (const [name, el] of others) {
    const b = box(el)
    if (name !== 'the chart' && (b.left < within.left - 0.5 || b.right > within.right + 0.5))
      wrong.push(`${name} runs from ${b.left} to ${b.right}, out of ${within.left} to ${within.right}`)
  }
  for (const option of options) {
    const name = `"${option.textContent}"`
    const b = box(option)
    // Its words, on one line inside it: the option's own box says nothing of them, since what it takes a press over
    // reaches past it.
    const words = document.createRange()
    words.selectNodeContents(option)
    const w = words.getBoundingClientRect()
    if (b.left < within.left - 0.5 || b.right > within.right + 0.5)
      wrong.push(`${name} runs from ${b.left} to ${b.right}, out of ${within.left} to ${within.right}`)
    if (
      w.left < b.left ||
      w.right > b.right ||
      w.top < b.top ||
      w.bottom > b.bottom ||
      words.getClientRects().length > 1
    )
      wrong.push(`the words of ${name} are cut (${w.left} to ${w.right} in ${b.left} to ${b.right})`)
    const [hi, lo] = [luminance(rgb(getComputedStyle(option).color)), luminance(ground(option))].sort((x, y) => y - x)
    if ((hi + 0.05) / (lo + 0.05) < 4.5) wrong.push(`${name} is ${((hi + 0.05) / (lo + 0.05)).toFixed(2)}:1`)
    // What a finger gets: 44px high about its middle and its own width, at least 44px.
    const middle = (b.top + b.bottom) / 2
    const reach = { left: b.left + 1, right: b.right - 1, top: middle - 21.5, bottom: middle + 21.5 }
    if (b.width < 44) wrong.push(`${name} is ${b.width}px wide`)
    for (const x of [reach.left, (b.left + b.right) / 2, reach.right])
      for (const y of [reach.top, middle, reach.bottom])
        if (document.elementFromPoint(x, y) !== option)
          wrong.push(`${name} does not take a press at ${Math.round(x)}, ${Math.round(y)}`)
    for (const [other, el] of others) {
      const o = box(el)
      if (reach.left < o.right - 0.5 && reach.right > o.left + 0.5 && reach.top < o.bottom && reach.bottom > o.top)
        // The figure's box has room over and under its digits; the digits themselves are what must stay clear.
        if (other !== 'the figure' || (b.left < o.right && b.top < o.bottom && b.bottom > o.top))
          wrong.push(`${name} takes presses meant for ${other}`)
    }
  }
  return wrong
}

/**
 * Runs in the page: what is wrong with the card of a day's figures. `longest` puts the longest name the card can give a
 * line, and a five-figure amount, in its last row first, which the demo data has no month for.
 */
function measureCard(longest) {
  const card = document.querySelector('[role="tooltip"]')
  if (!card || getComputedStyle(card).visibility !== 'visible') return ['no card is shown']
  const wrong = []
  const texts = (el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const found = []
    while (walk.nextNode()) if (walk.currentNode.data.trim()) found.push(walk.currentNode)
    return found
  }
  if (longest) {
    const [label, value] = [...card.querySelectorAll('li:last-child > span')].map((el) => texts(el))
    label[0].data = '6-month average, whole month'
    for (const more of label.slice(1)) more.data = ''
    value[0].data = '12.345,67 \u20ac'
  }
  const c = card.getBoundingClientRect()
  if (c.left < 0 || c.right > innerWidth || c.top < 0 || c.bottom > innerHeight)
    wrong.push(`the card is at ${c.left},${c.top} to ${c.right},${c.bottom}, off the screen`)
  if (card.scrollHeight > card.clientHeight + 1) wrong.push('the card has rows out of sight')
  for (const el of card.querySelectorAll('*'))
    if (getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth)
      wrong.push(`"${el.textContent}" is cut: it needs ${el.scrollWidth}px and has ${el.clientWidth}px`)
  for (const row of card.querySelectorAll('li')) {
    const [name, value] = [...row.children].map((el) => el.getBoundingClientRect())
    if (name.right > value.left + 0.5 || value.right > c.right) wrong.push(`"${row.textContent}" runs over its figure`)
  }
  for (const node of texts(card))
    for (const word of node.data.matchAll(/[^\s-]+-?/g)) {
      const range = document.createRange()
      range.setStart(node, word.index)
      range.setEnd(node, word.index + word[0].length)
      const lines = [...range.getClientRects()].filter((b) => b.width > 0)
      if (lines.length !== 1) wrong.push(`"${word[0]}" is broken over ${lines.length} lines`)
      else if (lines[0].left < c.left || lines[0].right > c.right) wrong.push(`"${word[0]}" runs out of the card`)
    }
  for (let across = 0.02; across < 1; across += 0.08)
    for (let down = 0.05; down < 1; down += 0.1) {
      const [x, y] = [c.left + c.width * across, c.top + c.height * down]
      const under = document.elementFromPoint(x, y)
      if (!card.contains(under))
        wrong.push(`a press on the card at ${Math.round(x)}, ${Math.round(y)} lands on "${under?.textContent}"`)
    }
  return wrong
}

/** What the opening says: the four figures, the key over the chart, which option is chosen and what the card reads. */
const openingSays = (
  page,
  chart,
) =>
  page.evaluate((selector) => {
    const opening = document.querySelector(selector).closest('[class*="_opening_"]')
    return {
      figures: ['Expenses', 'Income', 'Net saving', 'Invested'].map((name) => {
        const label = [...document.querySelectorAll('main span, main div, main p')].find(
          (el) => el.children.length === 0 && el.textContent.trim() === name,
        )
        return `${name} ${label?.nextElementSibling?.textContent}`
      }),
      key: [...opening.querySelectorAll('[class*="_key_"] li')].map((li) => li.textContent.trim()),
      chosen: opening.querySelector('[role="radio"][aria-checked="true"]')?.textContent,
      name: document.querySelector(selector).getAttribute('aria-label'),
      dashed: document.querySelectorAll(`${selector} path[stroke-dasharray]`).length,
      card: [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent).join(),
    }
  }, chart)

const CHOICE_WIDTHS = [
  [320, 568],
  [375, 667],
  [393, 852],
  [430, 932],
]

const chooseLine = async (
  page,
  name,
) => {
  await page.getByRole('radio', { name, exact: true }).click()
  await restMouse(page)
}

/** The choice between a typical month and the month before: how it is drawn, and what choosing does. */
async function checkChoice(
  screen,
  engine,
  browser,
) {
  const { context, page } = await openScreen(screen, browser, { width: 393, height: 852 }, screen.plans[0])
  const asked = []
  page.on('request', (request) => asked.push(request.url()))
  const where = `${screen.title}, ${engine}, the choice of line`
  for (const [width, height] of CHOICE_WIDTHS) {
    await page.setViewportSize({ width, height })
    await layoutFor(page, screen, false)
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      // Its colours fade from one scheme to the other, and are measured once they have, however long a busy runner takes.
      await page.waitForFunction(
        ({ selector, scheme }) =>
          matchMedia(`(prefers-color-scheme: ${scheme})`).matches &&
          !document.querySelector(selector).closest('[class*="_opening_"]').getAnimations({ subtree: true }).length,
        { selector: screen.chart, scheme: colorScheme },
      )
      for (const size of TEXT) {
        await page.evaluate((px) => {
          document.documentElement.style.fontSize = `${px}px`
          window.scrollTo(0, 0)
        }, size)
        await page.waitForTimeout(60)
        const wrong = await page.evaluate(measureChoice, screen.chart)
        count(`${where}, drawn`, wrong.length === 0)
        failures.push(
          ...wrong.map((w) => `${where} ${width}x${height}, ${(size / 16) * 100}% text, ${colorScheme}: ${w}`),
        )
        for (const name of ['Last month', 'Average']) {
          await chooseLine(page, name)
          for (const [key, longest] of [
            ['Home', false],
            ['End', false],
            ['End', true],
          ]) {
            await page.locator(screen.chart).first().press(key)
            const card = await page.evaluate(measureCard, longest)
            count(`${where}, the words of the card`, card.length === 0)
            const at = `${width}x${height}, ${(size / 16) * 100}% text, ${colorScheme}, ${name}, ${key}`
            failures.push(...card.map((w) => `${where} ${at}${longest ? ', longest words' : ''}: ${w}`))
            // Out of the way of the next press, and with its own words back.
            await page.locator(screen.chart).first().press('Escape')
          }
        }
      }
    }
  }
  await page.evaluate(() => (document.documentElement.style.fontSize = ''))
  await page.setViewportSize({ width: 393, height: 852 })

  const says = async () => {
    await page.locator(screen.chart).first().waitFor()
    await page.locator(screen.chart).first().press('End')
    return openingSays(page, screen.chart)
  }
  const press = async (name) => {
    // The card of the day just read is over the choice, and goes first.
    await page.locator(screen.chart).first().press('Escape')
    await chooseLine(page, name)
  }
  const expect = (
    what,
    ok,
    detail,
  ) => {
    count(`${where}, ${what}`, ok)
    if (!ok) failures.push(`${where}: ${what}: ${JSON.stringify(detail)}`)
  }
  const average = /^\d+-month average/
  const first = await says()
  expect(
    'opens on a typical month, named over the chart and in the card',
    first.chosen === 'Average' && average.test(first.key[1]) && /\d+-month average/.test(first.card),
    first,
  )
  asked.length = 0
  await press('Last month')
  const last = await says()
  expect(
    'draws the month before when it is chosen, named over the chart and in the card',
    last.chosen === 'Last month' &&
      last.key.length === 2 &&
      !/average/.test(`${last.key[1]}${last.card}${last.name}`) &&
      last.name !== first.name,
    last,
  )
  expect('draws one dashed line at a time', first.dashed === 1 && last.dashed === 1, [first.dashed, last.dashed])
  expect(
    'changes no figure and not the month\u2019s own line',
    `${last.figures}${last.key[0]}` === `${first.figures}${first.key[0]}`,
    [first, last],
  )
  await page.waitForTimeout(500)
  expect('asks the server for nothing', asked.length === 0, asked)
  await page.reload({ timeout: OPEN_MS })
  await openingGone(page, OPEN_MS)
  const again = await says()
  expect(
    'is still chosen when the page is loaded again',
    again.chosen === 'Last month' && again.key[1] === last.key[1],
    again,
  )
  await press('Average')
  await page.reload({ timeout: OPEN_MS })
  await openingGone(page, OPEN_MS)
  const back = await says()
  expect('and goes back', back.chosen === 'Average' && back.key[1] === first.key[1], back)
  await context.close()
}

/** From this wide the card floats at the day read, where under it it is docked to the chart (`useDockedTooltip`). */
const FLOATS = 720
/** Every width from a small phone to a computer, on both sides of where the card stops docking and the chart goes. */
const PRESS_SIZES = [
  [
    [320, 568],
    [375, 667],
    [393, 852],
    [430, 932],
    [568, 320],
  ],
  [
    [667, 375],
    [719, 900],
    [720, 900],
    [768, 1024],
    [820, 1180],
  ],
  [
    [844, 390],
    [852, 393],
    [899, 1000],
    [900, 1000],
    [1024, 768],
    [1280, 800],
  ],
]

/**
 * Days beside the check's own on which a press on the card is tried, on PRESS_PHONES. Of the month that the demo data ends
 * in: after it the Dashboard shows that month as a finished one.
 */
const PRESS_DAYS = ['2026-10-01', '2026-10-31']
const PRESS_PHONES = [
  [320, 568],
  [393, 852],
]

/**
 * How far inside the card a press is. A browser gives a finger that comes down by an edge to the control beside it: WebKit
 * from 3px inside the card, Chromium from 6px, to the part of an option that shows past the card. That is the browser's
 * own reading of a finger, and the option it presses is one that can be seen.
 */
const CLEAR_OF_EDGE = 8

/**
 * Runs in the page: where to press each option that the card of a day lies over, in the middle of what it covers. An
 * option that only reaches a few px under the card has no such place.
 */
function coveredOptions(clear) {
  const card = document.querySelector('[role="tooltip"]')?.getBoundingClientRect()
  if (!card) return null
  return [...document.querySelectorAll('main [class*="_against_"] [role="radio"]')].flatMap((option) => {
    const b = option.getBoundingClientRect()
    const [left, right] = [Math.max(b.left, card.left), Math.min(b.right, card.right)]
    const [top, bottom] = [Math.max(b.top, card.top), Math.min(b.bottom, card.bottom)]
    return right - left > 2 * clear && bottom - top > 2 * clear ? [[(left + right) / 2, (top + bottom) / 2]] : []
  })
}

/**
 * Runs in the page: how far down a finger or a mouse meets the chart at `x`, and not a bar or a button over it; null if
 * nowhere. A few px either side have to be the chart too, since a tap is not sent to a fraction of a pixel.
 */
function reachAt({ selector, x }) {
  const svg = document.querySelector(selector)
  const { top, bottom } = svg.getBoundingClientRect()
  const met = []
  const meets = (y) => [x - 4, x, x + 4].every((at) => svg.contains(document.elementFromPoint(at, y)))
  for (let y = Math.ceil(top) + 1; y < bottom; y += 2) if (meets(y)) met.push(y)
  return met.length ? { top: met[0], middle: met[Math.floor(met.length / 2)], whole: met[0] < top + 4 } : null
}

/**
 * A press on the card of a day, wherever it lies over the choice under it: the choice is not made and the card stays,
 * the second time too. The card is opened by a finger on days across the chart, and by a key and pressed by mouse (one
 * that has been on the chart closes the card as it leaves).
 */
async function checkCardPresses(
  screen,
  engine,
  browser,
  sizes,
  onDay = '',
) {
  const { context, page } = await openScreen(screen, browser, { width: 393, height: 852 }, screen.plans[0])
  const chart = page.locator(screen.chart).first()
  const now = () =>
    page.evaluate(() => ({
      chosen: document.querySelector('main [class*="_against_"] [aria-checked="true"]')?.textContent,
      saved: localStorage.getItem('expense:month-chart-against'),
      card: document.querySelector('[role="tooltip"]')?.textContent,
    }))
  const check = (
    what,
    ok,
    detail,
  ) => {
    count(`${screen.title}, ${engine}, ${what}${onDay}`, ok)
    if (!ok) failures.push(`${screen.title}, ${engine}, ${what}${onDay}: ${JSON.stringify(detail)}`)
  }
  /** Presses each option the card is over, twice, and says how many there were. */
  const pressCovered = async (
    pointer,
    at,
  ) => {
    const points = (await page.evaluate(coveredOptions, CLEAR_OF_EDGE)) ?? []
    const before = await now()
    for (const [x, y] of points) {
      const after = []
      for (let press = 0; press < 2; press++) {
        await (pointer === 'finger' ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
        // Two taps, not one of two: time for the first to do what it does.
        await page.waitForTimeout(80)
        after.push(await now())
      }
      const held = after.every((a) => a.chosen === 'Average' && a.saved !== 'last' && a.card === before.card)
      check('a press on the card stays on it', Boolean(before.card) && held, { ...at, pointer, x, y, before, after })
    }
    return points.length
  }
  for (const [width, height] of sizes)
    for (const size of [16, 24]) {
      await page.setViewportSize({ width, height })
      await page.evaluate((px) => (document.documentElement.style.fontSize = `${px}px`), size)
      await layoutFor(page, screen, width >= WIDE)
      await page.waitForTimeout(150)
      if (width >= WIDE) {
        const left = [await chart.count(), await page.locator('main [class*="_against_"] [role="radio"]').count()]
        check('no chart and no choice on a wide screen', left.join() === '0,0', { width, left })
        continue
      }
      await chart.waitFor()
      let covered = 0
      // As the page opens, and with the chart further up the screen, where a card may find no room above it.
      for (const down of [0, 60, 130]) {
        await page.evaluate((y) => window.scrollTo(0, y), down)
        await page.waitForTimeout(60)
        const plot = await chart.boundingBox()
        const at = { width, height, size, down }
        for (const across of [0.03, 0.4, 0.75, 0.97]) {
          await restMouse(page)
          const x = Math.round(plot.x + plot.width * across)
          const reach = await page.evaluate(reachAt, { selector: screen.chart, x })
          if (!reach) continue
          await page.touchscreen.tap(x, reach.middle)
          covered += await pressCovered('finger', { ...at, across })
          await chart.press('Escape')
        }
        for (const key of ['Home', 'End']) {
          await restMouse(page)
          await chart.press(key)
          covered += await pressCovered('mouse', { ...at, key })
          await chart.press('Escape')
        }
        // At the very top of the chart, where a floating card that reached down over it would take the mouse off and close.
        await restMouse(page)
        const x = Math.round(plot.x + plot.width * 0.3)
        const edge = await page.evaluate(reachAt, { selector: screen.chart, x })
        if (width >= FLOATS && edge?.whole) {
          for (const on of [0, 2, 4]) await page.mouse.move(x + on, edge.top)
          await page.waitForTimeout(60)
          check('a mouse at the top of the chart keeps its card', Boolean((await now()).card), at)
        }
        await restMouse(page)
      }
      check('the card lies over the choice somewhere, so the presses say something', covered > 0, { width, size })
    }
  await context.close()
}

/** Runs the jobs a few at a time. */
async function pool(jobs) {
  const left = [...jobs]
  const worker = async () => {
    for (let job = left.shift(); job; job = left.shift()) await job()
  }
  await Promise.all(Array.from({ length: PAGES_AT_ONCE }, worker))
}

const dev = startDev()
try {
  await waitForServer()
  for (const engine of ENGINES) {
    const browser = await launchOnDay(LAUNCH[engine])
    const otherDays = NAMES.includes('dashboard')
      ? await Promise.all(PRESS_DAYS.map((day) => launchOnDay(LAUNCH[engine], undefined, day)))
      : []
    await pool([
      ...NAMES.map((name) => SCREENS[name]).flatMap((screen) => [
        ...screen.plans.map((n) => () => checkDrawing(screen, engine, browser, n)),
        ...DEVICES.filter(({ width }) => width < WIDE || screen.keepsChartWide).map(
          (device) => () => checkGestures(screen, engine, browser, device),
        ),
        ...(screen === SCREENS.dashboard
          ? [
              () => checkMonths(screen, engine, browser),
              () => checkChoice(screen, engine, browser),
              ...PRESS_SIZES.map((sizes) => () => checkCardPresses(screen, engine, browser, sizes)),
            ]
          : []),
      ]),
      ...otherDays.map(
        (on, i) => () => checkCardPresses(SCREENS.dashboard, engine, on, PRESS_PHONES, `, on ${PRESS_DAYS[i]}`),
      ),
    ])
    await Promise.all([browser, ...otherDays].map((b) => b.close()))
  }
} finally {
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
}

for (const [what, { ok, failed }] of Object.entries(totals))
  console.log(`  ${failed ? 'FAIL' : 'ok  '} ${what}: ${ok} of ${ok + failed}`)
if (failures.length) {
  console.error(`\n${failures.length} problems:`)
  for (const failure of failures.slice(0, Number(process.env.SHOW ?? 60))) console.error(`  ${failure}`)
  process.exit(1)
}
const all = Object.values(totals).reduce((sum, t) => sum + t.ok, 0)
if (!all) {
  console.error('Nothing was measured')
  process.exit(1)
}
console.log(
  `\n${NAMES.join(' and ')}: the chart runs from border to border, scrolls and reads as it should: ${all} cases.`,
)
