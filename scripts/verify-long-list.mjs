#!/usr/bin/env node
/**
 * Playwright check that the long Transactions list never moves what the person is reading. A month of more than 300 rows
 * stops drawing every row once it has loaded that many and draws only the rows near the screen, guessing the height of
 * the rest from the rows like them it has measured (`src/ui/hooks/rowHeights.ts`). A guess that is wrong for rows above
 * the screen moves everything on it at that switch, where nothing can correct it, so this scrolls through the switch and
 * back, through the month picker, into Select all and out of a sheet, and fails on any row that moves by more than a pixel
 * when the page did not scroll it there. It also checks the guess itself: for each kind of row the height model has a
 * figure for, the figure is the height the row is drawn at.
 *
 * jsdom lays nothing out, so no unit test can see either. The rows are `longListData.mjs`: two months of 430, with refunds,
 * investments and withdrawals (a word under the amount), forecasts (the word and the status stack under the figure on a
 * phone), long descriptions and labels mixed in.
 *
 * Two ways in, as the app has two ways to read a ledger:
 * - csv: the writable demo instance (`npm run dev` with DOCS_CAPTURE=1, started here on CAPTURE_PORT, 5173 unless
 *   set) with the long months added to the demo CSV.
 * - ledger: the production build in DIST (`dist` unless set; run `npm run build` first) served by the stand-in server
 *   (`offlineStart/site.mjs`), which answers the ledger routes from the long months, labels included.
 *
 * ENGINES (chromium,webkit), MODES (csv,ledger), WIDTHS (320,375,1280) and SIZES (16,24, the browser's text size in px)
 * narrow a run. Exits 1 and says what moved if anything did.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { longCsv, longDataset, NOW } from './longListData.mjs'
import { openingGone } from './openingGone.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const DIST = process.env.DIST ?? join(ROOT, 'dist')
const list = (
  name,
  fallback,
) => (process.env[name] ?? fallback).split(',').filter(Boolean)
const ENGINES = list('ENGINES', 'chromium,webkit')
const MODES = list('MODES', 'csv,ledger')
const WIDTHS = list('WIDTHS', '320,375,1280').map(Number)
const SIZES = list('SIZES', '16,24').map(Number)
const HEIGHTS = { 320: 568, 375: 812 }

/** A row may sit this far from where the scroll put it: sub-pixel rounding. */
const MOVE_PX = 1
/** How far a figure may be from the drawn height: layout rounds to fractions of a pixel. */
const FIGURE_PX = 1

const { rowFigure } = await tsImport('#src/ui/hooks/rowHeights.ts', import.meta.url)

const failures = []
const fail = (
  where,
  what,
) => failures.push(`${where}: ${what}`)

/** Every transaction row in the page: its description, where it is, its shape, and its height. */
function snapshot() {
  const rows = []
  for (const rail of document.querySelectorAll('[class*="amountRail"]')) {
    const desc = rail.parentElement.querySelector('[class*="desc"]')?.textContent ?? ''
    if (!desc.startsWith('Row ')) continue
    const wrapper = rail.closest('[data-vrow]')
    const box = (wrapper ?? rail.parentElement).getBoundingClientRect()
    rows.push({
      key: desc,
      top: box.top,
      bottom: box.bottom,
      shape: wrapper ? Number(wrapper.dataset.shape) : null,
      height: box.height,
    })
  }
  const sample = document.querySelector('[data-vrow] [class*="amountRail"]')
  let container = sample
  while (container && getComputedStyle(container).containerType !== 'inline-size') container = container.parentElement
  return {
    y: window.scrollY,
    end: document.documentElement.scrollHeight - window.innerHeight,
    windowed: document.querySelector('[data-vrow]') !== null,
    rows,
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    rowWidth: container ? container.getBoundingClientRect().width : null,
    viewport: window.innerHeight,
  }
}

/** The row to follow: one well inside the screen, nearer the edge the page is scrolling away from. */
function anchorOf(
  snap,
  down,
) {
  const inside = snap.rows.filter((r) => r.top >= 70 && r.bottom <= snap.viewport - 70)
  return down ? inside.at(-1) : inside[0]
}

async function startDev() {
  const dev = spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], {
    cwd: ROOT,
    // The writable demo: a row opens its sheet and can be selected, which the read-only one cannot.
    env: { ...process.env, DOCS_CAPTURE: '1' },
    stdio: 'ignore',
    detached: true,
  })
  const base = `http://127.0.0.1:${PORT}`
  for (let start = Date.now(); Date.now() - start < 60_000;) {
    try {
      if ((await fetch(base)).ok) return { base, stop: () => process.kill(-dev.pid, 'SIGTERM') }
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  process.kill(-dev.pid, 'SIGTERM')
  throw new Error(`the dev server did not answer on ${base}`)
}

async function startLedger() {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error(`no build in ${DIST}: run npm run build first`)
  const { startSite } = await import('./offlineStart/site.mjs')
  const { serveLedgerParts } = await import('./offlineStart/ledgerApi.mjs')
  const { OWNER, demoDataset } = await import('./offlineStart/dataset.mjs')
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, longDataset(demoDataset(new Date(NOW))))
  return { base: site.origin, stop: () => site.close() }
}

/** The row list on one month of the Transactions tab, at a text size, scrolled to the top. */
async function openList(
  page,
  base,
  mode,
  px,
) {
  await page.clock.setFixedTime(new Date(NOW))
  if (mode === 'csv') {
    const csv = longCsv(ROOT)
    await page.route('**/fixtures/demo-expenses.csv?*', (route) =>
      route.fulfill({ contentType: 'application/javascript', body: `export default ${JSON.stringify(csv)}` }),
    )
  }
  await page.goto(`${base}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 60_000 })
  await openingGone(page)
  await page.evaluate((size) => {
    document.documentElement.style.fontSize = `${size}px`
  }, px)
  await page
    .locator('button:visible')
    .filter({ hasText: /^\d*Transactions$/ })
    .first()
    .click()
  await page.waitForFunction(() => document.querySelectorAll('[class*="amountRail"]').length > 50, null, {
    timeout: 30_000,
  })
  await page.waitForTimeout(500)
}

/**
 * Scrolls by `dy` and says how far the followed row is from where that scroll should have put it, at once and again
 * once the list has settled with the page still.
 */
async function step(
  page,
  dy,
  where,
  width,
) {
  const before = await page.evaluate(snapshot)
  const anchor = anchorOf(before, dy > 0)
  await page.mouse.move(width / 2, 300)
  await page.mouse.wheel(0, dy)
  await page.waitForTimeout(220)
  const after = await page.evaluate(snapshot)
  await page.waitForTimeout(260)
  const settled = await page.evaluate(snapshot)
  if (anchor) {
    const moved = after.rows.find((r) => r.key === anchor.key)
    if (moved) {
      const off = moved.top - anchor.top + (after.y - before.y)
      if (Math.abs(off) > MOVE_PX) {
        const switched =
          before.windowed !== after.windowed ? ' as the list switched to drawing only rows near the screen' : ''
        fail(where, `"${anchor.key}" moved ${off.toFixed(1)}px${switched} (scrolled ${before.y} to ${after.y})`)
      }
    }
    const late = settled.rows.find((r) => r.key === anchor.key)
    if (moved && late && settled.y === after.y && Math.abs(late.top - moved.top) > MOVE_PX)
      fail(where, `"${anchor.key}" moved ${(late.top - moved.top).toFixed(1)}px after the scroll had stopped`)
  }
  return settled
}

/** Down the whole month, through the switch, and back up to the top, or only down to where it has switched. */
async function scrollThrough(
  page,
  where,
  width,
  andBack = true,
) {
  let snap = await page.evaluate(snapshot)
  let switched = false
  for (let i = 0; i < 600 && snap.y < snap.end - 2; i++) {
    // Short steps while the list is about to switch, so the row followed across it is in view on both sides.
    const near = !snap.windowed && snap.rows.length >= 250
    snap = await step(page, Math.round(snap.viewport * (near ? 0.25 : 0.7)), `${where}, down`, width)
    if (!andBack && switched && snap.windowed) break
    switched ||= snap.windowed
    if (snap.y >= snap.end - 2) {
      await page.waitForTimeout(600)
      snap = await page.evaluate(snapshot)
    }
  }
  if (!switched) fail(where, 'the list never switched to drawing only the rows near the screen')
  if (!andBack) return
  for (let i = 0; i < 600 && snap.y > 0; i++)
    snap = await step(page, -Math.round(snap.viewport * 0.7), `${where}, up`, width)
}

/** Down to the middle of the month, where every row above is a guess until it has been seen. */
async function scrollToMiddle(
  page,
  width,
) {
  let snap = await page.evaluate(snapshot)
  for (let i = 0; i < 200 && !(snap.windowed && snap.y > snap.end / 2); i++)
    snap = await step(page, Math.round(snap.viewport * 0.7), 'to the middle', width)
  return snap
}

/** The followed row, after `act`, is where it was. */
async function stays(
  page,
  where,
  act,
) {
  const before = await page.evaluate(snapshot)
  const anchor = anchorOf(before, false)
  await act()
  await page.waitForTimeout(700)
  const after = await page.evaluate(snapshot)
  const now = after.rows.find((r) => r.key === anchor?.key)
  if (!anchor || !now) return fail(where, `"${anchor?.key}" is no longer on the screen`)
  if (Math.abs(now.top - anchor.top) > MOVE_PX)
    fail(
      where,
      `"${anchor.key}" moved ${(now.top - anchor.top).toFixed(1)}px (the page scrolled ${before.y} to ${after.y})`,
    )
}

/** Each kind of row is drawn at the height the model gives it, from a plain row's height and the row's own. */
async function checkFigures(
  page,
  where,
) {
  const snap = await page.evaluate(snapshot)
  const shapes = new Map()
  for (const row of snap.rows) {
    // A long description wraps, which no shape accounts for: leave those rows out.
    if (row.shape === null || row.key.includes('longer')) continue
    if (!shapes.has(row.shape)) shapes.set(row.shape, row.height)
  }
  if (typeof rowFigure !== 'function') return fail(where, 'the height model has no figure for a row by its shape')
  const plain = shapes.get(0)
  if (plain === undefined) return fail(where, 'no plain row was on the screen to measure the others against')
  for (const [shape, drawn] of shapes) {
    const labelled = shapes.get(shape % 4) ?? null
    const metrics = snap.rowWidth ? { rowWidth: snap.rowWidth, rem: snap.rem } : null
    const figure = rowFigure(shape, { plain, labelled, metrics })
    if (figure !== null && Math.abs(figure - drawn) > FIGURE_PX)
      fail(
        where,
        `a row of shape ${shape} is drawn ${drawn.toFixed(1)}px tall and the height model says ${figure.toFixed(1)}px`,
      )
  }
}

async function selectAll(
  page,
  where,
) {
  // The Select button is at the top of the list, far above the screen here; a press by Playwright would scroll to it.
  await stays(page, `${where}, entering select mode`, () =>
    page.getByRole('button', { name: 'Select', exact: true }).first().dispatchEvent('click'),
  )
  const all = page.getByRole('button', { name: /^Select (all|\d+|all \d+)$/ }).first()
  if (!(await all.count())) return fail(where, 'no button to select every row in select mode')
  await stays(page, `${where}, selecting every row`, () => all.click())
  await stays(page, `${where}, leaving select mode`, () =>
    page.getByRole('button', { name: 'Exit selection mode' }).first().click(),
  )
}

async function sheet(
  page,
  where,
) {
  // A row in the middle of the screen, pressed where it is: Playwright would first scroll one under the sticky bar.
  const snap = await page.evaluate(snapshot)
  const middle = snap.viewport / 2
  const row = snap.rows
    .filter((r) => r.top >= 70 && r.bottom <= snap.viewport - 70)
    .sort((a, b) => Math.abs((a.top + a.bottom) / 2 - middle) - Math.abs((b.top + b.bottom) / 2 - middle))[0]
  if (!row) return fail(where, 'no row whole on the screen to open')
  await stays(page, `${where}, a row's sheet opened and closed`, async () => {
    await page.mouse.click(Math.round((await page.viewportSize()).width / 2), (row.top + row.bottom) / 2)
    await page.getByRole('dialog').first().waitFor({ timeout: 5_000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => ![...document.querySelectorAll('[role="dialog"]')].some((d) => d.getBoundingClientRect().height > 0),
      null,
      { timeout: 5_000 },
    )
  })
}

/** Once the list has drawn another month, nothing on the screen moves by itself. */
async function settles(
  page,
  where,
) {
  await page.waitForTimeout(500)
  const first = await page.evaluate(snapshot)
  await page.waitForTimeout(700)
  const then = await page.evaluate(snapshot)
  for (const row of then.rows) {
    const was = first.rows.find((r) => r.key === row.key)
    if (was && row.top > 0 && row.top < then.viewport && Math.abs(row.top - was.top + (then.y - first.y)) > MOVE_PX)
      return fail(where, `"${row.key}" moved ${(row.top - was.top).toFixed(1)}px with no scroll`)
  }
}

async function monthPicker(
  page,
  where,
  width,
) {
  // Pressed where they are: on the narrowest phone with large text the header can push an arrow off the screen.
  await page.getByRole('button', { name: 'Previous month' }).first().dispatchEvent('click')
  await settles(page, `${where}, the month before`)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(600)
  await scrollThrough(page, `${where}, the month before`, width, false)
  await page.getByRole('button', { name: 'Next month' }).first().dispatchEvent('click')
  await settles(page, `${where}, back to the month after`)
}

async function run(
  browser,
  engine,
  mode,
  base,
) {
  for (const width of WIDTHS)
    for (const px of SIZES) {
      const where = `${engine}, ${mode}, ${width}px, ${px}px text`
      const context = await browser.newContext({
        viewport: { width, height: HEIGHTS[width] ?? 800 },
        locale: 'en-GB',
        timezoneId: 'Europe/Madrid',
        reducedMotion: 'reduce',
      })
      const page = await context.newPage()
      const count = failures.length
      try {
        await openList(page, base, mode, px)
        await scrollThrough(page, where, width)
        await scrollToMiddle(page, width)
        await checkFigures(page, where)
        await sheet(page, where)
        await selectAll(page, where)
        await monthPicker(page, where, width)
      } catch (error) {
        fail(
          where,
          `stopped: ${String(error.message ?? error)
            .split('\n')
            .slice(0, 12)
            .join(' / ')}`,
        )
      }
      console.log(`${failures.length === count ? 'ok  ' : 'FAIL'} ${where}`)
      await context.close()
    }
}

const playwright = await import('playwright')
const servers = {}
try {
  if (MODES.includes('csv')) servers.csv = await startDev()
  if (MODES.includes('ledger')) servers.ledger = await startLedger()
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch()
    for (const mode of MODES) await run(browser, engine, mode, servers[mode].base)
    await browser.close()
  }
} finally {
  for (const server of Object.values(servers)) await server.stop()
}

if (failures.length) {
  console.log(`\n${failures.length} moves or wrong figures:`)
  for (const line of failures.slice(0, 60)) console.log(`  ${line}`)
  if (failures.length > 60) console.log(`  and ${failures.length - 60} more`)
  process.exit(1)
}
console.log('\nThe long list kept every row where the scroll put it, and every figure was the drawn height.')
