#!/usr/bin/env node
/**
 * Playwright check of the tables that scroll sideways under a fixed first column, in Chromium and WebKit, on the demo
 * instance: in Goals the comparison of scenarios, the milestone table in its card and the one in its sheet, and in
 * Analytics the monthly totals, the spending grid, the cash reconciliation and the yearly overview. Nothing of the
 * columns that scroll may be drawn inside the fixed one, a faded cell's figure included.
 *
 * A browser rounds the scroller's edge and the fixed cell's fill to screen pixels each on its own. Where they round
 * apart, a pixel of the scrolling columns shows beside the names, and which pixel depends on where the table happens
 * to sit on the screen. So each table is moved across a pixel in steps, on screens of one, two and three pixels to
 * the CSS pixel, and scrolled to several places, uneven ones and the far end included. For the look, the columns that
 * scroll are painted one loud colour and the scroller's own edge shadow another, which changes no size, and the
 * picture of the fixed column must hold neither.
 *
 * It also holds what the cover must not take away: with more to scroll to, the shadow at a Goals table's right edge is
 * drawn (and at the far end it is not), and the ring round a focused cell of the first column that scrolls, which
 * starts where the cover ends, is as thick on that side as on the others. The demo plan's two milestones fit any
 * phone, so it is given twelve, which the sheet is offered for. The card's own table pages on a phone and never
 * scrolls there, so it is scrolled on a wide page.
 *
 * By hand, and in `verify-goals-browser.yml`. Starts its own dev server on CAPTURE_PORT (5173 unless set), with
 * DOCS_CAPTURE=1 so it has the seeded demo data and nothing real. Nothing in it reads today's date. Exits 1 and says
 * what was measured if anything fails.
 *
 * ENGINES=chromium,webkit (default).
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { launchOnDay } from './checkDay.mjs'
import { openingGone } from './openingGone.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }

/** Width, screen pixels to the CSS pixel, and the root font size (16 is normal text, 24 is 150%). */
const SCREENS = [
  { width: 320, density: 2, text: 16 },
  { width: 320, density: 2, text: 24, analytics: true },
  { width: 375, density: 2, text: 16 },
  { width: 375, density: 3, text: 24, analytics: true },
  { width: 393, density: 3, text: 16, analytics: true },
  { width: 393, density: 3, text: 24 },
  { width: 393, density: 1, text: 16 },
  { width: 430, density: 3, text: 16 },
  { width: 430, density: 2, text: 24 },
  { width: 1024, density: 1, text: 16, wide: true, analytics: true },
  { width: 1024, density: 2, text: 16, wide: true, analytics: true },
]
/** How many screens are looked at side by side, each in a window of its own. */
const AT_ONCE = 3
const SCHEMES = ['dark', 'light']
/** How far into a pixel the table is pushed, in CSS pixels. */
const STEPS = [0, 0.2, 0.4, 0.5, 0.6, 0.8, 0.9]
/** Where the table is scrolled to, as parts of all it can scroll; the pixel counts they give are uneven. */
const PLACES = [0.083, 0.37, 0.61, 1]

/** The least of a table, across the way it scrolls, that the shadow at its edge is looked for in. */
const MIN_ROOM = 24

const OTHERS = 'rgb(255, 0, 255)'
const SHADOW = 'rgb(0, 255, 0)'
/**
 * Up to the rules between rows and not under them, where no text ever is. Those are see-through in the milestone table,
 * and Chromium lets a scrolling cell's background through them all the same, so they are made solid.
 */
const PAINT = `
  [data-fixed-column-check] :is(th, td):not(:first-child),
  [data-fixed-column-check] :is(th, td):not(:first-child) * {
    background: ${OTHERS} padding-box !important;
    color: ${OTHERS} !important;
  }
  [data-fixed-column-check] :is(th, td) { border-color: var(--color-border) !important; }
  /* A scenario's dot may be either colour itself. */
  [data-fixed-column-check] tr > :first-child * { background: none !important; }
  [data-fixed-column-check], [data-fixed-column-shadow] { --scroll-edge: ${SHADOW} !important; }
  /* The shadow is the scroller's own, and a figure at the edge may be green. */
  [data-fixed-column-shadow] > table { visibility: hidden !important; }
  [data-fixed-column-ring] td:focus-visible { outline-color: ${SHADOW} !important; }
`

const TABLES = [
  {
    name: 'Scenarios side by side',
    shadow: true,
    mustScroll: () => true,
    open: async (page) => {
      await pickChart(page, 'Compare')
      return page.getByRole('region', { name: 'Scenarios side by side' })
    },
  },
  {
    name: 'Milestones, in the card',
    mustScroll: ({ wide }) => wide === true,
    onWide: true,
    ring: true,
    shadow: true,
    open: async (
      page,
      { wide },
    ) => {
      if (!wide) await pickChart(page, 'Milestones')
      return page.getByRole('region', { name: 'Years to milestone' })
    },
  },
  {
    name: 'Milestones, in the sheet',
    mustScroll: () => true,
    ring: true,
    shadow: true,
    mustOpen: true,
    open: async (page) => {
      await pickChart(page, 'Milestones')
      const all = page.getByRole('button', { name: 'All milestones' })
      if ((await all.count()) === 0) return null
      await all.click()
      return page.getByRole('dialog').getByRole('region', { name: 'Years to milestone' })
    },
  },
]

/** Analytics' own, looked at on fewer screens: they share the rule, and what differs is where they sit. */
const ANALYTICS_TABLES = [
  {
    name: 'Monthly totals',
    // Its five columns fit a wide page.
    mustScroll: ({ wide }) => !wide,
    open: async (page) => {
      await pickView(page, 'Overview')
      await page.getByRole('button', { name: 'Table', exact: true }).click()
      return scrollerOf(page, 'Net saving')
    },
  },
  {
    name: 'Spending grid',
    mustScroll: () => true,
    open: async (page) => {
      await pickView(page, 'Spending')
      await page.getByRole('radio', { name: 'Grid' }).click()
      return scrollerOf(page, 'Category')
    },
  },
  {
    name: 'Cash reconciliation',
    mustScroll: () => true,
    open: async (page) => {
      await pickView(page, 'Cash')
      await page.locator('summary', { hasText: 'Full reconciliation table' }).click()
      return scrollerOf(page, 'Carryover')
    },
  },
  {
    name: 'Yearly overview',
    // A phone has cards in its place.
    onlyWide: true,
    mustScroll: () => true,
    open: (page) => scrollerOf(page, 'Net worth'),
  },
]

const failures = []
let looked = 0

function startDev() {
  return spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], {
    cwd: ROOT,
    env: { ...process.env, DOCS_CAPTURE: '1' },
    stdio: 'ignore',
    detached: true,
  })
}

function stopDev(dev) {
  if (!dev?.pid) return
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    try {
      dev.kill('SIGTERM')
    } catch {
      /* already exited */
    }
  }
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

/** The demo plan has two milestones, which fit any phone. Twelve take more than a page, so the sheet is offered and scrolls. */
async function twelveMilestones(
  page,
  { wide },
) {
  await page.getByRole('tab', { name: 'Assumptions' }).click()
  const have = () => page.getByLabel('Milestone name', { exact: true }).count()
  await page.getByRole('button', { name: '+ Add milestone' }).waitFor()
  while ((await have()) < 12) {
    const before = await have()
    await page.getByRole('button', { name: '+ Add milestone' }).click()
    await page.waitForFunction(
      (count) => document.querySelectorAll('[aria-label="Milestone name"]').length > count,
      before,
    )
  }
  await page.getByRole('tab', { name: wide ? 'Plan' : 'Chart', exact: true }).click()
}

async function pickChart(
  page,
  name,
) {
  await page.locator('[aria-label="Secondary chart view"]').getByRole('radio', { name, exact: true }).click()
}

function pickView(
  page,
  name,
) {
  return page.getByRole('tablist', { name: 'Analytics view' }).getByRole('tab', { name }).click()
}

/** What scrolls the table that has a column of this name. */
function scrollerOf(
  page,
  column,
) {
  return page
    .locator('table')
    .filter({ has: page.locator('th', { hasText: new RegExp(`^${column}$`) }) })
    .locator('..')
}

/**
 * Moves the scroller into a pixel and scrolls it, then says where it and its fixed column are once that is drawn.
 * The sheet lies on its side on an upright phone, so the places are given along the way the table scrolls (`from`
 * to `to`, the fixed column ending at `fixedTo`) and across it (`acrossFrom` to `acrossTo`, cut to the screen).
 */
function place(
  scroller,
  { step, part },
) {
  return scroller.evaluate(
    async (el, { step, part }) => {
      // On top of its own margin: a table in a card is drawn out to the card's edge by one.
      el.style.marginLeft = ''
      el.style.marginLeft = `calc(${getComputedStyle(el).marginLeft} + ${step}px)`
      const all = el.scrollWidth - el.clientWidth
      el.scrollLeft = all * part
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const box = el.getBoundingClientRect()
      const cells = [...el.querySelectorAll('tr > :first-child')]
      const fixed = cells.map((cell) => cell.getBoundingClientRect())
      // A cell much wider than tall is drawn much taller than wide where the table is on its side.
      const head = cells[0]
      const turned =
        Math.abs(fixed[0].width - head.offsetHeight) < Math.abs(fixed[0].width - head.offsetWidth) &&
        head.offsetWidth !== head.offsetHeight
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      return {
        all,
        at: el.scrollLeft,
        turned,
        from: turned ? box.top : box.left,
        to: turned ? box.bottom : box.right,
        fixedTo: Math.min(...fixed.map((cell) => (turned ? cell.bottom : cell.right))),
        acrossFrom: Math.max(turned ? box.left : box.top, 0),
        acrossTo: Math.min(turned ? box.right : box.bottom, turned ? innerWidth : innerHeight),
        edge: 0.6 * rem,
      }
    },
    { step, part },
  )
}

/**
 * The picture of the strip of the table from `from` to `to` along its scroll, as rows of red, green and blue, turned
 * back upright where the table is on its side, so a column of the picture is always a column of the table.
 */
async function pixels(
  page,
  where,
  from,
  to,
) {
  const along = { start: Math.floor(from), size: Math.ceil(to) - Math.floor(from) }
  const across = { start: Math.floor(where.acrossFrom), size: Math.floor(where.acrossTo - where.acrossFrom) }
  if (along.size < 1 || across.size < 1)
    throw new Error(`Nothing of the table is on the screen: ${JSON.stringify(where)}`)
  const clip = where.turned
    ? { x: across.start, y: along.start, width: across.size, height: along.size }
    : { x: along.start, y: across.start, width: along.size, height: across.size }
  const picture = sharp(await page.screenshot({ clip })).removeAlpha()
  const { data, info } = await (where.turned ? picture.rotate(-90) : picture)
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, start: along.start }
}

const isOthers = (
  r,
  g,
  b,
) => r - g > 70 && b - g > 70
const isShadow = (
  r,
  g,
  b,
) => g - r > 40 && g - b > 40

/**
 * How many pixels of the picture, in the columns from `from` up to `to`, pass the test, and the first column that has
 * one. A pixel with none above or below it does not count: the paint can show as a dot where two rows meet, and no text
 * comes that near the rule between them.
 */
function count(
  shot,
  from,
  to,
  test,
) {
  const passes = (
    x,
    y,
  ) => {
    if (y < 0 || y >= shot.height) return false
    const i = (y * shot.width + x) * 3
    return test(shot.data[i], shot.data[i + 1], shot.data[i + 2])
  }
  let found = 0
  let first = null
  for (let x = Math.max(0, from); x < Math.min(shot.width, to); x++) {
    for (let y = 0; y < shot.height; y++) {
      if (!passes(x, y) || !(passes(x, y - 1) || passes(x, y + 1))) continue
      found++
      first ??= x
    }
  }
  return { found, first }
}

/**
 * Focuses the first cell that scrolls, in the second row, by the keyboard, and gives how many screen pixels of its ring
 * there are on each side: the fewest along the middle half of the side, so a corner does not count.
 */
async function ringSides(
  page,
  scroller,
  step,
  density,
) {
  const { turned } = await place(scroller, { step, part: 0 })
  await scroller.locator('td[data-row="0"]').first().focus()
  await page.keyboard.press('ArrowDown')
  const cell = await scroller.evaluate(async (el) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const focused = document.activeElement
    if (focused !== el.querySelector('td[data-row="1"]') || !focused.matches(':focus-visible')) return null
    const { left, right, top, bottom } = focused.getBoundingClientRect()
    // With the largest text a phone's sheet has room for about one row under its heads, which then lie over the cell.
    const fits = [left + 4, right - 4].every((x) =>
      [top + 4, bottom - 4].every((y) => focused.contains(document.elementFromPoint(x, y))),
    )
    return { left, right, top, bottom, fits }
  })
  if (!cell) return null
  if (!cell.fits) return 'cut'
  const [from, to] = turned ? [cell.top, cell.bottom] : [cell.left, cell.right]
  const [acrossFrom, acrossTo] = turned ? [cell.left, cell.right] : [cell.top, cell.bottom]
  const shot = await pixels(page, { turned, acrossFrom: acrossFrom - 2, acrossTo: acrossTo + 3 }, from - 2, to + 2)
  const drawn = (
    x,
    y,
  ) => {
    const i = (y * shot.width + x) * 3
    return isShadow(shot.data[i], shot.data[i + 1], shot.data[i + 2])
  }
  // Up to eight pixels in from the side, which is past the ring and short of the one opposite.
  const deep = 8 * density
  const fewest = (
    length,
    at,
  ) => {
    let least = Infinity
    for (let along = Math.ceil(length / 4); along < (length * 3) / 4; along++) {
      let thick = 0
      for (let depth = 0; depth < deep; depth++) if (at(along, depth)) thick++
      least = Math.min(least, thick)
    }
    return least
  }
  return {
    left: fewest(shot.height, (y, d) => drawn(d, y)),
    right: fewest(shot.height, (y, d) => drawn(shot.width - 1 - d, y)),
    top: fewest(shot.width, (x, d) => drawn(x, d)),
    bottom: fewest(shot.width, (x, d) => drawn(x, shot.height - 1 - d)),
  }
}

async function checkRing(
  page,
  scroller,
  label,
  { density, text },
) {
  await scroller.evaluate((el) => el.setAttribute('data-fixed-column-ring', ''))
  let seen = false
  for (const step of STEPS) {
    const sides = await ringSides(page, scroller, step, density)
    if (sides === 'cut') continue
    looked++
    seen = true
    if (!sides) {
      failures.push(`${label}: the first cell that scrolls did not take the focus, so its ring was not looked at`)
    } else if (Math.min(...Object.values(sides)) < 2 * density) {
      failures.push(
        `${label}: the focus ring of the first cell that scrolls is not ${2 * density} screen pixels thick all round ` +
          `(${JSON.stringify(sides)}, pushed ${step}px into a pixel)`,
      )
    }
  }
  // At normal text there is room for the cell on every screen, so the ring has to have been looked at.
  if (!seen && text === 16) failures.push(`${label}: no whole cell on the screen, so its focus ring was not looked at`)
  await scroller.evaluate((el) => {
    document.activeElement?.blur()
    el.removeAttribute('data-fixed-column-ring')
    el.style.marginLeft = ''
  })
}

/** The shadow at the right edge, with the table hidden: there with more to scroll to, gone at the far end. */
async function checkShadow(
  page,
  scroller,
  label,
) {
  await scroller.evaluate((el) => el.setAttribute('data-fixed-column-shadow', ''))
  const drawn = async (where) =>
    count(await pixels(page, where, where.to - where.edge, where.to), 0, Infinity, isShadow).found
  const start = await place(scroller, { step: 0, part: 0 })
  // A sheet with the largest text on the narrowest phone leaves the table a few pixels, too few for a shadow to show in.
  if (start.acrossTo - start.acrossFrom < MIN_ROOM) return
  looked++
  if ((await drawn(start)) === 0) {
    failures.push(`${label}: no shadow at the right edge with ${start.all}px left to scroll to`)
  }
  for (const step of [0, 0.5]) {
    const end = await drawn(await place(scroller, { step, part: 1 }))
    looked++
    if (end > 0) {
      failures.push(`${label}: ${end} pixels of shadow at the right edge at the far end, pushed ${step}px into a pixel`)
    }
  }
}

async function checkTable(
  page,
  table,
  label,
  screen,
) {
  const { density } = screen
  const scroller = await table.open(page, screen)
  if (!scroller) {
    if (table.mustOpen) failures.push(`${label}: not offered, so nothing was checked`)
    return false
  }
  await scroller.waitFor()
  await scroller.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  if (table.ring) await checkRing(page, scroller, label, screen)
  const { all } = await place(scroller, { step: 0, part: 0 })
  if (all < 8) {
    if (table.mustScroll(screen))
      failures.push(`${label}: the table does not scroll sideways (${all}px), so nothing was checked`)
    return false
  }

  if (table.shadow) await checkShadow(page, scroller, label)
  await scroller.evaluate((el) => {
    el.removeAttribute('data-fixed-column-shadow')
    el.setAttribute('data-fixed-column-check', '')
  })

  for (const step of STEPS) {
    for (const part of PLACES) {
      const where = await place(scroller, { step, part })
      // Two pixels before the scroller as well: what is drawn there is past its edge, and is none of its columns' place either.
      const shot = await pixels(page, where, where.from - 2, where.fixedTo)
      // Only pixels that lie whole to the left of the fixed column's right edge: the one the edge crosses is shared.
      const end = Math.floor((where.fixedTo - shot.start) * density + 0.01)
      looked++
      for (const [what, test] of [
        ['of the other columns', isOthers],
        ["of the scroller's edge shadow", isShadow],
      ]) {
        // Only Goals' scrollers draw one, and the cash table's own ticks are green.
        if (test === isShadow && !table.shadow) continue
        const { found, first } = count(shot, 0, end, test)
        if (found === 0) continue
        const from = (first / density + shot.start - where.from).toFixed(2)
        failures.push(
          `${label}: ${found} pixels ${what} inside the fixed column, the first ${from}px from its left edge ` +
            `(scrolled ${where.at.toFixed(1)} of ${all}px, pushed ${step}px into a pixel)`,
        )
      }
    }
  }
  await scroller.evaluate((el) => {
    el.removeAttribute('data-fixed-column-check')
    el.style.marginLeft = ''
    el.scrollLeft = 0
  })
  return true
}

async function checkScreen(
  browser,
  engine,
  screen,
  scheme,
) {
  const { width, density, text, wide } = screen
  const context = await browser.newContext({
    viewport: { width, height: 852 },
    deviceScaleFactor: density,
    hasTouch: true,
    colorScheme: scheme,
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  try {
    await page.goto(`${BASE}/`)
    await page.waitForSelector('text=Recent activity', { timeout: 20000 })
    await openingGone(page)
    await page.evaluate((px) => {
      document.documentElement.style.fontSize = `${px}px`
    }, text)
    await page.addStyleTag({ content: PAINT })
    await page.getByRole('button', { name: 'Goals', exact: true }).click()
    await twelveMilestones(page, screen)
    if (!wide) await page.waitForSelector('[aria-label="Secondary chart view"]', { timeout: 20000 })
    const checked = []
    for (const table of wide ? TABLES.filter((t) => t.onWide) : TABLES) {
      const label = `${engine} ${width}px x${density} ${scheme} text ${text}px, ${table.name}`
      if (await checkTable(page, table, label, screen)) checked.push(table.name)
    }
    if (screen.analytics) {
      if (!wide) await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
      await page.getByRole('button', { name: 'Analytics', exact: true }).click()
      for (const table of ANALYTICS_TABLES.filter((t) => wide || !t.onlyWide)) {
        const label = `${engine} ${width}px x${density} ${scheme} text ${text}px, ${table.name}`
        if (await checkTable(page, table, label, screen)) checked.push(table.name)
      }
    }
    console.log(`${engine} ${width}px x${density} ${scheme} text ${text}px: ${checked.join('; ') || 'nothing scrolls'}`)
  } finally {
    await context.close()
  }
}

async function main() {
  if (await answers()) throw new Error(`Something already answers on ${BASE}; set CAPTURE_PORT to a free port.`)
  const dev = startDev()
  try {
    await waitForServer()
    for (const engine of ENGINES) {
      const browser = await launchOnDay(LAUNCH[engine])
      try {
        const left = SCREENS.flatMap((screen) => SCHEMES.map((scheme) => [screen, scheme]))
        const next = async () => {
          for (let look = left.shift(); look; look = left.shift()) await checkScreen(browser, engine, ...look)
        }
        await Promise.all(Array.from({ length: AT_ONCE }, next))
      } finally {
        await browser.close()
      }
    }
  } finally {
    stopDev(dev)
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} faults in ${looked} looks:\n${failures.join('\n')}`)
    process.exit(1)
  }
  console.log(
    `Fixed columns OK: ${looked} looks in ${ENGINES.join(' and ')}, nothing of another column in any and every focus ring whole`,
  )
}

main().catch((err) => {
  console.error(err.message ?? err)
  process.exit(1)
})
