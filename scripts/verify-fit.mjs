#!/usr/bin/env node
/**
 * Walks every screen and sheet of the app on the demo instance at phone sizes and fails when something does not fit:
 * text cut by its box, a hint wider than its field, text past the screen or its card, texts drawn over each other, a
 * word split across lines, a control under 44px, a strip that scrolls sideways, and, with a keyboard's worth of height
 * gone, a sheet whose title, focused field or main button cannot be reached. `fit/measure.mjs` has the rules,
 * `fit/screens.mjs` the walk.
 *
 * Before the app, each engine measures a page of known faults (`fit/knownFaults.mjs`), and the run stops if a rule misses
 * its own or reports a good control. A screen on which no control was measured fails too.
 *
 * Each screen is opened once per engine and measured at 320, 375, 393 and 430px wide with text at 100, 125 and 150%
 * (the browser's default font size at 16, 20 and 24px, which is what a larger-text setting changes), without being
 * opened again. Light theme only: the dark theme changes colours and nothing that takes room.
 *
 * Faults main already had are in `fit/baseline.txt`, which may only shrink: a fault not in it fails the run, a listed
 * one more than 4px worse fails it, and a line the run no longer finds is listed as fixed, for the next refresh of the
 * baseline to take out. Its lines are what CI measures on Linux, in both engines (its "Measured on" line says so). A
 * label near a wrap can wrap on one system and not another, and selects and colour inputs are drawn by the system, so a
 * run on a Mac differs by some lines: it prints them and fails only on a screen that would not open. Cuts that are
 * meant are in `fit/allowed.mjs`.
 *
 * Environment:
 * - ENGINES: chromium, webkit or both, comma separated. Unset, Chromium on Linux and WebKit elsewhere.
 * - FIT_SCREENS: only these screens, by id, comma separated; `add-*` for every id that starts with `add-`.
 * - FIT_RECORD=1: take out of the baseline what this run no longer finds, for the engines and screens it ran, after a
 *   change that fixed faults. It never adds one: a new fault is fixed, or allowed with its reason if it is meant.
 *   Recording an engine is refused on a system other than the one its lines were measured on; take them from a CI run
 *   instead, with FIT_FROM. An engine the baseline has no line for is recorded whole, which is how an engine is moved to
 *   another system: take its lines out, name the system in "Measured on" and record.
 * - FIT_FROM: a report written by FIT_REPORT (CI uploads one with each run) to judge or record instead of running the
 *   browsers: `FIT_FROM=fit-report-chromium.json FIT_RECORD=1 node scripts/verify-fit.mjs`.
 * - FIT_REPORT: a file to write every fault to, as JSON.
 * - CAPTURE_PORT: the port of the dev server it starts (5173 when unset).
 */
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWED } from './fit/allowed.mjs'
import { allowanceFor, formatBaseline, judge, measuredOn, parseBaseline, recordBaseline } from './fit/compare.mjs'
import { checkRules } from './fit/knownFaults.mjs'
import { measureFit, measureKeyboard } from './fit/measure.mjs'
import { SCREENS } from './fit/screens.mjs'
import { openingGone } from './openingGone.mjs'
import { leaving, stayLocal } from './stayLocal.mjs'
import { SETS } from './verifyReviewCardData.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = join(ROOT, 'scripts/fit/baseline.txt')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? (process.platform === 'linux' ? 'chromium' : 'webkit'))
  .split(',')
  .filter(Boolean)
const ONLY = (process.env.FIT_SCREENS ?? '').split(',').filter(Boolean)
const RECORD = process.env.FIT_RECORD === '1'
const FROM = process.env.FIT_FROM

/** Phone widths, each with its phone's height: the smallest iPhone, the usual one, a 393-point one, the largest. */
const WIDTHS = [
  { width: 320, height: 568 },
  { width: 375, height: 812 },
  { width: 393, height: 852 },
  { width: 430, height: 932 },
]
const TEXT = [100, 125, 150]
const SIZES = WIDTHS.flatMap(({ width }) => TEXT.map((text) => `${width}@${text}`))
/** What a phone keyboard leaves visible above it, and the sizes the keyboard case is measured at. */
const KEYBOARD_HEIGHT = 390
const KEYBOARD_SIZES = [
  { width: 393, text: 100 },
  { width: 393, text: 150 },
  { width: 320, text: 100 },
  { width: 320, text: 150 },
]
const HOME = { width: 393, height: 852 }

/** Pages read today's date (the open month, what is due), so the clock is fixed to keep every run the same. */
const DEMO_DATE = '2026-10-15T12:00:00'

/** The capture routes the dev server lacks, answered as a set-up phone so Settings › Capture and To review show. */
const CAPTURE_ROUTES = {
  // Invented payments to review (the To review card's own check uses the same), so its sheets can be walked.
  '/api/recommendations': (() => {
    const recommendations = SETS.seven()
    return { recommendations, next: null, openCount: recommendations.length, dueCount: recommendations.length }
  })(),
  '/api/capture-keys': {
    keys: [{ keyId: 'k1', label: 'My phone', createdAt: '2026-10-01T09:00:00Z', lastUsedAt: null }],
  },
  '/api/capture-cards': {
    cards: [{ source: 'example-bank', digitsKind: 'card', digits: '1234', accountId: 1 }],
    waiting: [],
  },
  '/api/capture-templates': { templates: [] },
  '/api/capture-card-bills': { cardBills: [] },
  '/api/capture-status': { sources: [], malformed: 0, endpoint: 'https://capture.example.com/push', shortcutUrl: null },
}

/** The walk's fixed day and capture answers, for this check and any other that opens the same screens. */
export async function prepareWalk(context) {
  await stayLocal(context)
  await context.clock.setFixedTime(new Date(DEMO_DATE))
  await context.addInitScript(() => localStorage.setItem('exp-theme', 'light'))
  await context.route('**/api/**', (route) => {
    const body = CAPTURE_ROUTES[new URL(route.request().url()).pathname]
    return body ? route.fulfill({ json: body }) : route.continue()
  })
}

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

async function waitForServer(ms = 60000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await answers()) return
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error('Dev server did not start')
}

/**
 * Two frames, then every running animation or transition taken to its end (a sheet eases its height after a resize),
 * then a frame more: what is measured is where things come to rest.
 */
async function settle(page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)))
    await frame()
    await frame()
    for (const animation of document.getAnimations()) {
      if (animation.playState === 'running' && animation.effect?.getTiming().iterations !== Infinity) animation.finish()
    }
    await frame()
  })
}

/**
 * Until nothing in the page has changed or scrolled for 300ms, or 4s have passed: a screen that draws what it read a
 * moment after it opens, or a sheet that places a focused field after the keyboard's delay, is measured once done.
 */
async function quiet(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let timer = 0
        const done = () => {
          observer.disconnect()
          document.removeEventListener('scroll', restart, true)
          resolve(undefined)
        }
        const restart = () => {
          clearTimeout(timer)
          timer = setTimeout(done, 300)
        }
        const observer = new MutationObserver(restart)
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
        document.addEventListener('scroll', restart, true)
        restart()
        setTimeout(done, 4000)
      }),
  )
}

/**
 * A phone keyboard as the page sees one: the page keeps its height and the visible area (`visualViewport`) shrinks to
 * what is left above the keys, which is what the app watches to know a keyboard is up (useKeyboardOpen) and what its
 * sheets place themselves in. No desktop engine has a keyboard, so the visible height is set by hand; `null` takes it
 * away again.
 */
async function keyboard(
  page,
  visibleHeight,
) {
  await page.evaluate((height) => {
    const vv = window.visualViewport
    if (!vv) return
    if (height === null) delete vv.height
    else Object.defineProperty(vv, 'height', { configurable: true, get: () => height })
    vv.dispatchEvent(new Event('resize'))
  }, visibleHeight)
}

/** Until an element has not moved for five frames in a row, or 3s have passed. */
async function still(locator) {
  await locator.evaluate(
    (el) =>
      new Promise((resolve) => {
        let last = ''
        let same = 0
        const started = performance.now()
        const tick = () => {
          const r = el.getBoundingClientRect()
          const now = `${Math.round(r.top)},${Math.round(r.left)}`
          same = now === last ? same + 1 : 0
          last = now
          if (same >= 5 || performance.now() - started > 3000) resolve(undefined)
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
}

async function setText(
  page,
  percent,
) {
  await page.evaluate(
    (px) => {
      document.documentElement.style.fontSize = px
    },
    percent === 100 ? '' : `${(16 * percent) / 100}px`,
  )
}

/** The helpers a screen's steps are written with. */
export function helpers(page) {
  const dialog = (name) =>
    page.getByRole('dialog', { name, exact: true }).or(page.getByRole('alertdialog', { name, exact: true }))
  return {
    page,
    nav: async (name) => {
      await page
        .getByRole('navigation', { name: 'Sections' })
        .getByRole('button', { name: new RegExp(`${name}$`) })
        .click()
    },
    tab: (name) => page.getByRole('tab', { name, exact: true }),
    btn: (name) => page.getByRole('button', { name, exact: typeof name === 'string' }),
    dialog,
    topDialog: () => page.locator('[role="dialog"], [role="alertdialog"]').last(),
    /** Opens every folded section on the page, so what is inside them is measured too. */
    unfold: async () => {
      await page.evaluate(() => {
        for (const d of document.querySelectorAll('main details:not([open])'))
          d.querySelector(':scope > summary')?.click()
      })
      await settle(page)
    },
  }
}

/** Back to the Dashboard with nothing open, as each screen's steps expect. */
async function reset(page) {
  for (let i = 0; i < 6; i++) {
    const open = page.locator('[role="dialog"], [role="alertdialog"]')
    if ((await open.count()) === 0) break
    const discard = page.getByRole('alertdialog').getByRole('button', { name: /^(Discard|Leave)$/ })
    if (await discard.count()) await discard.first().click()
    else await page.keyboard.press('Escape')
    await page.waitForTimeout(120)
  }
  if (await page.locator('[role="dialog"], [role="alertdialog"]').count()) {
    await reload(page)
    return
  }
  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('button', { name: /Dashboard$/ })
    .click()
  await page.evaluate(() => window.scrollTo(0, 0))
}

async function reload(page) {
  await page.setViewportSize(HOME)
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 30000 })
  await openingGone(page)
  // Every measure depends on the app's own font; without it a fallback takes other widths and the run reports faults
  // that are not there.
  const font = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].some(
      (face) => face.family.replace(/["']/g, '') === 'Manrope' && face.status === 'loaded',
    )
  })
  if (!font) throw new Error("The app's font (Manrope) did not load, so nothing measured would be true.")
}

async function measureScreen(
  page,
  screen,
  h,
  engine,
  found,
  hasNew,
) {
  const rootHandle = screen.root
    ? await screen.root(h).elementHandle()
    : screen.scope === 'page'
      ? await page.locator('body').elementHandle()
      : await h.topDialog().elementHandle()
  for (const { width, height } of WIDTHS) {
    await page.setViewportSize({ width, height })
    for (const text of TEXT) {
      await setText(page, text)
      await settle(page)
      const read = async () => {
        const faults = await page.evaluate(measureFit, { root: rootHandle })
        return faults.map((f) => ({ engine, screen: screen.id, size: `${width}@${text}`, ...f }))
      }
      let faults = await read()
      // A busy machine can take longer than `settle` to put a pop-up back in place after a change of size. A fault the
      // baseline does not have is read again once the page is quiet, and counts if it is still there.
      if (hasNew(faults)) {
        await quiet(page)
        await settle(page)
        faults = await read()
      }
      found.push(...faults)
    }
  }
  if (screen.field) {
    for (const { width, text } of KEYBOARD_SIZES) {
      await page.setViewportSize({ width, height: WIDTHS.find((w) => w.width === width)?.height ?? HOME.height })
      await setText(page, text)
      const field = screen.field(h)
      // Every size starts from the sheet at its top, as a person opening it finds it, and not from where the size
      // before left it.
      await field.evaluate((el) => {
        for (let e = el.parentElement; e; e = e.parentElement) if (e.scrollTop) e.scrollTop = 0
        window.scrollTo(0, 0)
      })
      await settle(page)
      await field.focus()
      await keyboard(page, KEYBOARD_HEIGHT)
      // The app's own mark that a keyboard is up, then the field where the sheet ends up placing it.
      await page
        .waitForFunction(() => document.documentElement.hasAttribute('data-keyboard-open'), null, { timeout: 2000 })
        .catch(() => {})
      await quiet(page)
      await settle(page)
      await still(field)
      const handles = {
        field: await field.elementHandle(),
        main: screen.main ? await screen.main(h).elementHandle() : null,
      }
      const faults = await page.evaluate(measureKeyboard, handles)
      for (const f of faults) found.push({ engine, screen: screen.id, size: `${width}@${text}`, ...f })
      await field.blur()
      await keyboard(page, null)
      await page
        .waitForFunction(() => !document.documentElement.hasAttribute('data-keyboard-open'), null, { timeout: 2000 })
        .catch(() => {})
    }
  }
  await setText(page, 100)
  await page.setViewportSize(HOME)
  await settle(page)
}

async function runEngine(
  engine,
  screens,
  found,
  hasNew,
) {
  const playwright = await import('playwright')
  const browser = await playwright[engine].launch()
  await checkRules(browser)
  const context = await browser.newContext({
    viewport: HOME,
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
    locale: 'en-GB',
  })
  await prepareWalk(context)
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const h = helpers(page)
  await reload(page)
  for (const screen of screens) {
    const started = Date.now()
    try {
      await reset(page)
      await screen.open(h)
      // What a screen asks the server for draws a moment after it opens; measuring before that is measuring nothing.
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {})
      await quiet(page)
      if (screen.scope === 'page') await h.unfold()
      else await h.topDialog().waitFor()
      await settle(page)
      await measureScreen(page, screen, h, engine, found, hasNew)
      // A screen that presses a link out reads it first and compares it; anything still here was not expected.
      const out = Object.values(await leaving(page)).flat()
      if (out.length) throw new Error(`the browser was sent to ${out.join(' and ')}`)
      if (screen.reloadAfter) await reload(page)
      console.log(`  ${engine} ${screen.id} (${Date.now() - started}ms)`)
    } catch (error) {
      const message = String(error?.message ?? error).split('\n')[0]
      found.push({ engine, screen: screen.id, size: 'open', rule: 'walk', element: 'steps', px: 0, detail: message })
      console.log(`  ${engine} ${screen.id}: could not open (${message})`)
      await reload(page).catch(() => {})
    }
  }
  await browser.close()
}

function line(f) {
  const px = f.px ? ` ${f.px}px` : ''
  const detail = f.detail ? ` (${f.detail})` : ''
  return `${f.engine} ${f.size.padEnd(7)} ${f.screen} | ${f.rule} | ${f.element}${px}${detail}`
}

async function main() {
  const named = (id) => ONLY.some((p) => (p.endsWith('*') ? id.startsWith(p.slice(0, -1)) : id === p))
  const screens = ONLY.length ? SCREENS.filter((s) => named(s.id)) : SCREENS
  if (!FROM && !ENGINES.length) throw new Error('ENGINES names no engine, so nothing would be measured')
  if (!screens.length) throw new Error(`No screen is called ${ONLY.join(' or ')}`)
  const started = Date.now()
  /** @type {import('./fit/compare.mjs').Found[]} */
  let found = []
  let engines = ENGINES
  let platform = process.platform
  const baselineText = await readFile(BASELINE, 'utf8')
  const baseline = parseBaseline(baselineText)
  const systems = measuredOn(baselineText)
  const judged = (engine) => systems[engine] === platform
  if (FROM) {
    const report = JSON.parse(await readFile(FROM, 'utf8'))
    found = report.found
    engines = report.engines
    platform = report.platform
  }
  const elsewhere = engines.filter((engine) => !judged(engine))
  if (RECORD && elsewhere.length) {
    throw new Error(
      `The baseline's lines for ${elsewhere.join(' and ')} are not measured on ${platform}, where a label near a wrap ` +
        'can wrap differently, so they are not recorded from it. Take them from the fit report CI uploads with the ' +
        `Goals browser run: FIT_FROM=fit-report-${elsewhere[0]}.json FIT_RECORD=1 node scripts/verify-fit.mjs`,
    )
  }
  if (!FROM) {
    if (await answers()) throw new Error(`Something already answers on ${BASE}; set CAPTURE_PORT to a free port.`)
    const dev = startDev()
    // Stop the server however the run ends, Ctrl-C included: it runs in its own process group.
    const stop = () => {
      stopDev(dev)
      process.exit(130)
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    const hasNew = (faults) => {
      const { fresh, worse } = judge(faults, ALLOWED, baseline, { engines: [], screens: [], sizes: [] })
      return fresh.length + worse.length > 0
    }
    try {
      await waitForServer()
      for (const engine of ENGINES) await runEngine(engine, screens, found, hasNew)
    } finally {
      stopDev(dev)
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
    if (process.env.FIT_REPORT) {
      await writeFile(process.env.FIT_REPORT, JSON.stringify({ platform: process.platform, engines, found }, null, 1))
    }
  }
  found = found.filter((f) => screens.some((s) => s.id === f.screen))

  // A screen that would not open was not measured: its baseline lines are neither seen nor gone.
  const unopened = new Set(found.filter((f) => f.rule === 'walk').map((f) => f.screen))
  const ran = { engines, screens: screens.map((s) => s.id).filter((id) => !unopened.has(id)), sizes: SIZES }
  const walkFailures = found.filter((f) => f.rule === 'walk')
  const rest = found.filter((f) => f.rule !== 'walk')
  const seconds = Math.round((Date.now() - started) / 1000)

  if (RECORD) {
    const allowedOut = rest.filter((f) => !allowanceFor(ALLOWED, f))
    const header = (await readFile(BASELINE, 'utf8'))
      .split('\n')
      .filter((l) => l.startsWith('#'))
      .join('\n')
    await writeFile(BASELINE, formatBaseline(recordBaseline(baseline, allowedOut, ran), header))
    console.log(`Recorded the baseline for ${engines.join(', ')} over ${screens.length} screens in ${seconds}s.`)
  }
  const { fresh, known, worse, gone, unusedAllowed } = judge(
    rest,
    ALLOWED,
    RECORD ? parseBaseline(await readFile(BASELINE, 'utf8')) : baseline,
    ran,
  )

  // Off the system an engine's lines were measured on, its differences are shown for information and decide nothing:
  // CI's Linux run decides.
  const judgedEngines = engines.filter(judged)
  const failing = {
    fresh: fresh.filter((f) => judged(f.engine)),
    worse: worse.filter((f) => judged(f.engine)),
    gone: gone.filter((g) => judged(g.engine)),
    unused: judgedEngines.length ? unusedAllowed : [],
  }
  for (const f of walkFailures) console.log(`WALK ${f.engine} ${f.screen}: ${f.detail}`)
  for (const f of failing.fresh) console.log(`NEW  ${line(f)}`)
  for (const f of failing.worse) console.log(`WORSE ${line(f)}, against ${f.was}px in the baseline`)
  // A baseline line the run no longer finds, or an allowance that allows nothing now, is something fixed: listed for
  // the next refresh of the baseline but not failing the run. A change that fixes a fault and merges without taking
  // its line out must not fail the next, unrelated change; the price is that a fault which comes back before the
  // refresh passes as the known one until then.
  for (const g of failing.gone) console.log(`FIXED ${g.engine} ${g.size} ${g.key}`)
  for (const a of failing.unused)
    console.log(`FIXED ALLOWANCE ${a.screen} | ${a.rule} | ${a.element}: allows nothing now`)
  if (failing.gone.length || failing.unused.length) {
    console.log(
      `\n${failing.gone.length} baseline lines and ${failing.unused.length} allowances are fixed; remove them in the ` +
        'next baseline refresh (docs/TESTING.md, "Refreshing the fit baseline").',
    )
  }
  if (elsewhere.length) {
    for (const f of [...fresh, ...worse].filter((f) => !judged(f.engine))) console.log(`DIFFERS ${line(f)}`)
    console.log(
      `\nThe baseline's lines for ${elsewhere.join(' and ')} are not measured on ${platform}, so what differs is listed ` +
        "and not judged: look through it for the screen you changed. CI's Linux run decides.",
    )
  }
  const counts = `${screens.length} screens × ${engines.length} engine(s) × ${SIZES.length} sizes in ${seconds}s`
  const failures = walkFailures.length + failing.fresh.length + failing.worse.length
  if (failures) {
    console.log(
      `\nFit check failed (${counts}): ${failing.fresh.length} new, ${failing.worse.length} worse, ` +
        `${walkFailures.length} times a screen would not open or had no control to measure. ` +
        `${known.length} known faults from the baseline were seen again.`,
    )
    process.exit(1)
  }
  console.log(
    judgedEngines.length
      ? `Fit check passed (${counts}): nothing new or worse; ${known.length} known faults from the baseline seen again.`
      : `Fit check ran (${counts}): every screen opened, and no engine it ran is judged on this machine.`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message ?? err)
    process.exit(1)
  })
}
