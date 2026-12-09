#!/usr/bin/env node
/**
 * Playwright check of the opening screen on an installed-style start: the worker and the saved copy are already there,
 * then the app is opened again with the access check answering at once, after 150 ms and after 1.5 s. Chromium and
 * WebKit, against the production build in `dist` (run `npm run build` first), served the way Cloudflare Pages serves it.
 *
 * Every frame it records whether the screen is up, where the mark sits, whether the egg is moving and how far into its
 * own opening the header mark is, and checks that the screen is up at least as long as the opening, that it leaves
 * within a fade of the app being ready, that the mark does not move while it waits, and that the header's opening
 * waits under the screen and starts as it fades, so it is seen whole.
 *
 * Then a hidden start, which is what an installed app on an iPhone does: it runs the page while the launch still hides
 * it. A headless browser never hides a page, so the check does what a hidden page does to it: animation frames are held
 * and the page says it is hidden, while CSS animations run on. After a second the page is shown, and the egg must
 * start then, from its beginning, with the screen still up. An egg that starts with the page instead is over by then.
 *
 * Manual, like the other `verify:*` scripts, and not in CI: it samples frames, and a shared runner drops them. Exits 1
 * and says what was observed if anything fails.
 *
 * ENGINES=chromium,webkit (default), DIST=<build directory> (default `dist`).
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { tsImport } from 'tsx/esm/api'
import { NEWEST_DESCRIPTION, OWNER, demoDataset } from './offlineStart/dataset.mjs'
import { serveLedgerParts } from './offlineStart/ledgerApi.mjs'
import { startSite } from './offlineStart/site.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = process.env.DIST ?? join(ROOT, 'dist')
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }
const { OPENING_MS } = await tsImport('#src/ui/components/openingOnce.ts', import.meta.url)
const { EXIT_MS } = await tsImport('#src/ui/hooks/motion.ts', import.meta.url)
const ACCESS_MS = { fast: 0, normal: 150, slow: 1500 }
/** What a frame and a loaded runner add to a timer the app sets itself. */
const SLACK_MS = 120
/** How long the hidden start stays hidden, about what an iPhone's launch takes. */
const HIDDEN_MS = 1_000
/** How far into the egg's opening it may be on the first frames after the page is shown. */
const STARTED_WITHIN_MS = 150

const failures = []
function check(
  where,
  what,
  ok,
  detail = '',
) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${where}: ${what}${ok ? '' : ` (${detail})`}`)
  if (!ok) failures.push(`${where}: ${what} (${detail})`)
}

/** Runs in the page from its first line: one entry per frame. */
function record() {
  const log = (window.__opening = { frames: [] })
  const start = performance.now()
  const tick = () => {
    const screen = [...document.querySelectorAll('div[aria-hidden]')].find(
      (element) => getComputedStyle(element).position === 'fixed' && element.querySelector('[data-testid="logo"]'),
    )
    const moving = screen?.querySelector('g')?.getAnimations().length ?? 0
    const header = document.querySelector('header [data-testid="logo"] g')?.getAnimations()[0]
    log.frames.push({
      header: header ? header.currentTime : null,
      leaving: Boolean(screen && /leaving/.test(screen.className)),
      t: performance.now(),
      up: Boolean(screen),
      top: screen ? Math.round(screen.querySelector('[data-testid="logo"]').getBoundingClientRect().top) : null,
      moving: moving > 0,
      app: Boolean(document.querySelector('nav')),
    })
    if (performance.now() - start < 5000) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

/**
 * Runs in the page from its first line, before the app: what a hidden page does to it. Animation frames wait until
 * `__show()`, and the page says it is hidden until then; timers and CSS animations run on, as they do.
 */
function hideUntilShown() {
  const realFrame = window.requestAnimationFrame.bind(window)
  const realCancel = window.cancelAnimationFrame.bind(window)
  let hidden = true
  const held = new Map()
  let next = 1
  window.__realFrame = realFrame
  window.requestAnimationFrame = (callback) => {
    if (!hidden) return realFrame(callback)
    held.set(-next, callback)
    return -next++
  }
  window.cancelAnimationFrame = (id) => (id < 0 ? held.delete(id) : realCancel(id))
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  window.__show = () => {
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    const callbacks = [...held.values()]
    held.clear()
    for (const callback of callbacks) realFrame(callback)
  }
}

/** Shows the hidden page and reads the first frames after: whether the screen is up and how far in the egg is. */
function showAndRead() {
  const openingScreen = () =>
    [...document.querySelectorAll('div[aria-hidden]')].find(
      (element) => getComputedStyle(element).position === 'fixed' && element.querySelector('[data-testid="logo"]'),
    )
  const upWhenShown = Boolean(openingScreen())
  window.__show()
  return new Promise((resolve) => {
    const into = []
    const tick = () => {
      const animation = openingScreen()?.querySelector('g')?.getAnimations()[0]
      into.push(animation ? Math.round(animation.currentTime) : null)
      if (into.length < 6) window.__realFrame(tick)
      else resolve({ upWhenShown, into })
    }
    window.__realFrame(tick)
  })
}

/** A site answering as a signed-in person, opened once so the worker and the saved copy are there. */
async function installed(browser) {
  const site = await startSite({ root: DIST })
  site.state.api.set('/api/access/status', { status: 'allowed', email: OWNER })
  serveLedgerParts(site, demoDataset(new Date()))
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })
  const first = await context.newPage()
  await first.goto(`${site.origin}/`)
  await first.evaluate(() => navigator.serviceWorker.ready)
  await first.getByText(NEWEST_DESCRIPTION).first().waitFor({ timeout: 15_000 })
  await first.waitForTimeout(1_500)
  await first.close()
  return { site, context }
}

for (const engine of ENGINES) {
  const browser = await LAUNCH[engine].launch()
  for (const [speed, accessMs] of Object.entries(ACCESS_MS)) {
    const where = `${engine}, ${speed} start`
    const { site, context } = await installed(browser)
    if (accessMs) site.slow('/api/access/status', accessMs)

    const page = await context.newPage()
    await page.addInitScript(record)
    await page.goto(`${site.origin}/`)
    await page.waitForTimeout(5_300)
    const { frames } = await page.evaluate(() => window.__opening)
    const up = frames.filter((frame) => frame.up)
    const firstMove = frames.find((frame) => frame.moving)
    const appAt = frames.find((frame) => frame.app)?.t
    const goneAt = up.at(-1)?.t

    check(where, 'the egg moves', firstMove !== undefined)
    check(
      where,
      `the screen is up at least as long as the opening (${OPENING_MS} ms)`,
      up.length > 0 && goneAt - up[0].t >= OPENING_MS,
      `up for ${Math.round(goneAt - up[0]?.t)} ms`,
    )
    check(
      where,
      'the screen leaves within a fade of the app being ready and the opening over',
      appAt !== undefined &&
        firstMove !== undefined &&
        goneAt <= Math.max(appAt, firstMove.t + OPENING_MS) + EXIT_MS.fade + SLACK_MS,
      `app ready ${Math.round(appAt)} ms, screen gone ${Math.round(goneAt)} ms`,
    )
    const headerUnder = frames.filter((frame) => frame.up && !frame.leaving && frame.header !== null)
    check(
      where,
      'the header mark does not move while the screen covers it, before its fade',
      headerUnder.length === 0,
      `${headerUnder.length} frames, from ${Math.round(headerUnder[0]?.t)} ms`,
    )
    const afterCover = frames.slice(frames.indexOf(up.at(-1)) + 1, frames.indexOf(up.at(-1)) + 4)
    const headerStart = afterCover.find((frame) => frame.header !== null)?.header
    check(
      where,
      `the header opening is under way once the screen has gone, no further in than the fade (within ${EXIT_MS.fade + STARTED_WITHIN_MS} ms)`,
      headerStart !== undefined && headerStart <= EXIT_MS.fade + STARTED_WITHIN_MS,
      `ms into the header opening on the frames after: ${afterCover.map((frame) => (frame.header === null ? 'none' : Math.round(frame.header))).join(', ')}`,
    )
    const tops = new Set(up.map((frame) => frame.top))
    check(where, 'the mark does not move while it waits', tops.size === 1, `tops ${[...tops].join(', ')}`)
    console.log(
      `       egg from ${Math.round(firstMove?.t)} ms, app ready ${Math.round(appAt)} ms, ` +
        `screen gone ${Math.round(goneAt)} ms, header opening at ${Math.round(headerStart)} ms just after`,
    )
    await context.close()
    await site.close()
  }

  const where = `${engine}, hidden start`
  const { site, context } = await installed(browser)
  const page = await context.newPage()
  await page.addInitScript(hideUntilShown)
  await page.goto(`${site.origin}/`)
  await page.waitForTimeout(HIDDEN_MS)
  const { upWhenShown, into } = await page.evaluate(showAndRead)
  check(where, 'the screen is still up when the page is shown', upWhenShown)
  check(
    where,
    `the egg starts once the page is shown, from its beginning (within ${STARTED_WITHIN_MS} ms)`,
    into.some((ms) => ms !== null && ms <= STARTED_WITHIN_MS),
    `ms into the opening on the first frames after showing: ${into.map((ms) => ms ?? 'none').join(', ')}`,
  )
  console.log(`       ms into the opening on the first frames shown: ${into.map((ms) => ms ?? 'none').join(', ')}`)
  await context.close()
  await site.close()
  await browser.close()
}

if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nverify-opening: all passed')
