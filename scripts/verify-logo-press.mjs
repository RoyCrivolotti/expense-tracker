#!/usr/bin/env node
/**
 * Playwright check of pressing the mark in the header (phones) and the sidebar (desktop), in Chromium and WebKit, on the
 * demo instance.
 *
 * A press plays a short lead-in and then the opening. The check does not sample frames as they come, which a loaded
 * runner drops: it presses, pauses the mark's animations and steps them through every 4 ms of the press by hand,
 * reading where the egg is drawn and how opaque it is each time. Every step must stay close to the one before, so a
 * jump anywhere (at the press, where the lead-in hands over to the opening, or at the end) fails it. Without the lead-in
 * the egg vanishes and its swing starts 46 degrees up the nest on the first frame, which is what it is here to catch.
 *
 * It also checks that the button takes up no room of its own, that a finger has 44px to hit without covering the menu
 * button beside it, that a tap, Enter and Space all play it, that a press while it plays does not start it over, that
 * focus shows a ring, and that with reduced motion a press moves nothing.
 *
 * Manual, like the other `verify:*` scripts: it needs a browser and a dev server. Starts its own on CAPTURE_PORT (5173
 * unless set), with DOCS_CAPTURE=1 so it has the seeded demo data and nothing real. Nothing in it reads today's date.
 * Exits 1 and says what was measured if anything fails.
 *
 * ENGINES=chromium,webkit (default).
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const LAUNCH = { chromium, webkit }
const LABEL = 'Replay the logo animation'

const VIEWPORTS = [
  { name: '375x812', width: 375, height: 812, phone: true },
  { name: '320x568', width: 320, height: 568, phone: true },
  { name: '900x800 icon-only sidebar', width: 900, height: 800, phone: false },
  { name: '1280x800', width: 1280, height: 800, phone: false },
]

/**
 * How far the egg may move, in CSS px, and how much its opacity may change, in one 4 ms step. The opening fades the egg
 * in over 120 ms on an ease-out, about 0.15 in its steepest step; a jump is the whole way, 1.
 */
const STEP_MS = 4
const MAX_MOVE_PX = 1.5
const MAX_FADE = 0.25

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

/** The visible mark's button: the header's on a phone, the sidebar's from 768px. */
const markButton = (page) => page.locator(`button[aria-label="${LABEL}"]:visible`)

async function openApp(
  browser,
  viewport,
  reducedMotion = 'no-preference',
) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 2,
    hasTouch: viewport.phone,
    colorScheme: 'light',
    reducedMotion,
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 20000 })
  // The once-per-open opening (and the loading screen before it) must be over before a press means anything.
  await page.waitForFunction(
    (label) => {
      const cover = [...document.querySelectorAll('div[aria-hidden]')].some(
        (element) => getComputedStyle(element).position === 'fixed' && element.querySelector('[data-testid="logo"]'),
      )
      const button = [...document.querySelectorAll(`button[aria-label="${label}"]`)].find((b) => b.offsetParent)
      return !cover && button && button.getAnimations({ subtree: true }).length === 0
    },
    LABEL,
    { timeout: 10000 },
  )
  return { page, context }
}

/**
 * Presses the visible mark from inside the page, pauses its animations at once and steps them through the press. Each
 * sample is where the egg is drawn on screen and its opacity, so the swing and the egg's own move both count.
 */
function stepThroughPress(
  page,
  step,
) {
  return page.evaluate(
    async ({ label, step }) => {
      const button = [...document.querySelectorAll(`button[aria-label="${label}"]`)].find((b) => b.offsetParent)
      const egg = button.querySelector('g > path')
      const pose = () => {
        const box = egg.getBoundingClientRect()
        return { x: box.x, y: box.y, w: box.width, h: box.height, opacity: Number(getComputedStyle(egg).opacity) }
      }
      const rest = pose()
      button.click()
      // React applies the press in a microtask, before the next frame is drawn.
      await Promise.resolve()
      const animations = button.getAnimations({ subtree: true })
      for (const animation of animations) animation.pause()
      const end = Math.max(
        ...animations.map((a) => {
          const timing = a.effect.getComputedTiming()
          return timing.endTime
        }),
      )
      const leadIn = Math.min(...animations.map((a) => a.effect.getComputedTiming().endTime))
      const samples = []
      const at = (t) => {
        for (const animation of animations) animation.currentTime = t
        samples.push({ t, ...pose() })
      }
      for (let t = 0; t < end; t += step) at(t)
      // Either side of the hand-over and of the end, to the millisecond.
      for (const t of [leadIn - 1, leadIn, leadIn + 1, end - 1]) at(t)
      samples.sort((a, b) => a.t - b.t)
      for (const animation of animations) animation.finish()
      return { rest, samples, end, leadIn, count: animations.length }
    },
    { label: LABEL, step },
  )
}

function worstStep(samples) {
  const worst = { move: 0, moveAt: 0, fade: 0, fadeAt: 0 }
  for (let i = 1; i < samples.length; i += 1) {
    const [a, b] = [samples[i - 1], samples[i]]
    const move = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h))
    const fade = Math.abs(a.opacity - b.opacity)
    if (move > worst.move) Object.assign(worst, { move, moveAt: b.t })
    if (fade > worst.fade) Object.assign(worst, { fade, fadeAt: b.t })
  }
  return worst
}

const samePose = (
  a,
  b,
  tolerance = 0.5,
  fade = 0.01,
) =>
  Math.abs(a.x - b.x) <= tolerance &&
  Math.abs(a.y - b.y) <= tolerance &&
  Math.abs(a.w - b.w) <= tolerance &&
  Math.abs(a.h - b.h) <= tolerance &&
  Math.abs(a.opacity - b.opacity) <= fade
const show = (p) => `x ${p.x.toFixed(1)} y ${p.y.toFixed(1)} w ${p.w.toFixed(1)} h ${p.h.toFixed(1)} o ${p.opacity}`

/** Resolves when the visible mark has nothing playing. */
const settles = (page) =>
  page.waitForFunction(
    (label) =>
      [...document.querySelectorAll(`button[aria-label="${label}"]`)]
        .find((b) => b.offsetParent)
        .getAnimations({ subtree: true }).length === 0,
    LABEL,
    { timeout: 5000 },
  )

const playing = (page) =>
  page.evaluate(
    (label) =>
      [...document.querySelectorAll(`button[aria-label="${label}"]`)]
        .find((b) => b.offsetParent)
        .getAnimations({ subtree: true }).length,
    LABEL,
  )

async function checkPress(
  browser,
  engine,
  viewport,
) {
  const where = `${engine} ${viewport.name}`
  console.log(`\n${where}`)
  const { page, context } = await openApp(browser, viewport)
  const button = markButton(page)
  check(where, 'exactly one mark button is showing', (await button.count()) === 1, `${await button.count()}`)

  // The button is the mark's own size, so it changed nothing around it.
  const boxes = await button.evaluate((b) => {
    const own = b.getBoundingClientRect()
    const mark = b.querySelector('svg').getBoundingClientRect()
    return { own: [own.width, own.height], mark: [mark.width, mark.height] }
  })
  check(
    where,
    'the button is exactly the size of the mark',
    boxes.own[0] === boxes.mark[0] && boxes.own[1] === boxes.mark[1],
    JSON.stringify(boxes),
  )

  // A finger 21px out from the middle in any direction still lands on it, and it does not cover the menu button.
  const reach = await button.evaluate((b) => {
    const box = b.getBoundingClientRect()
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    const hits = (
      x,
      y,
    ) => b.contains(document.elementFromPoint(x, y))
    const before = b.closest('header')?.querySelector('button')
    const left = before && before !== b ? before.getBoundingClientRect() : null
    const area = getComputedStyle(b, '::before')
    return {
      size: [parseFloat(area.width), parseFloat(area.height)],
      edges: [hits(cx, cy - 21), hits(cx, cy + 21), hits(box.right + 5, cy), hits(box.left - 5, cy)],
      menuClear: left ? !b.contains(document.elementFromPoint(left.right - 1, left.y + left.height / 2)) : true,
    }
  })
  check(
    where,
    'the area a finger can hit is 44 by 44',
    reach.size[0] === 44 && reach.size[1] === 44,
    reach.size.join('x'),
  )
  check(where, 'a press just off the mark still lands on it', reach.edges.every(Boolean), reach.edges.join(','))
  check(where, 'the menu button beside it keeps all of its own area', reach.menuClear)

  // The press, step by step.
  const press = await stepThroughPress(page, STEP_MS)
  check(where, 'a press plays two animations on the nest and two on the egg', press.count === 4, `${press.count}`)
  check(
    where,
    'the first frame of a press is the mark at rest',
    samePose(press.samples[0], press.rest),
    `${show(press.samples[0])} vs ${show(press.rest)}`,
  )
  const last = press.samples.at(-1)
  check(
    where,
    'the last frame of a press is the mark at rest',
    samePose(last, press.rest),
    `${show(last)} vs ${show(press.rest)}`,
  )
  const worst = worstStep(press.samples)
  check(
    where,
    `no ${STEP_MS} ms step jumps: lead-in ${Math.round(press.leadIn)} ms, all ${Math.round(press.end)} ms`,
    worst.move <= MAX_MOVE_PX && worst.fade <= MAX_FADE,
    `${worst.move.toFixed(2)}px at ${worst.moveAt} ms, ${worst.fade.toFixed(2)} opacity at ${worst.fadeAt} ms`,
  )
  const handOver = press.samples.filter((s) => Math.abs(s.t - press.leadIn) <= 1)
  check(
    where,
    'the hand-over from the lead-in to the opening is seamless',
    handOver.length >= 2 && handOver.every((s) => samePose(s, handOver[0], 0.3, 0.05)),
    handOver.map(show).join(' / '),
  )
  await settles(page)
  const after = await button.evaluate((b) => b.querySelector('g').getAttribute('class'))
  check(where, 'when it is over the mark has no animation class left', !after, `${after}`)

  // Real input: a tap or a click, Enter, Space.
  if (viewport.phone) await button.tap()
  else await button.click()
  check(where, `a ${viewport.phone ? 'tap' : 'click'} plays it`, (await playing(page)) > 0)
  const startTimes = (b) =>
    Promise.all(b.getAnimations({ subtree: true }).map((a) => a.ready)).then((all) => all.map((a) => a.startTime))
  const [started] = await button.evaluate(startTimes)
  // Past the lead-in, so the second press lands on the opening part.
  await page.waitForTimeout(400)
  if (viewport.phone) await button.tap()
  else await button.click()
  const startedAgain = await button.evaluate(startTimes)
  check(
    where,
    'a press while it plays does not start it over',
    startedAgain.length > 0 && startedAgain.every((t) => t === started),
    `${started} then ${startedAgain}`,
  )
  await settles(page)

  await button.focus()
  for (const key of ['Enter', ' ']) {
    await page.keyboard.press(key)
    check(where, `${key === ' ' ? 'Space' : 'Enter'} plays it`, (await playing(page)) > 0)
    await settles(page)
  }
  // Enter and Space were keys pressed on it, so its focus counts as keyboard focus now.
  const ring = await button.evaluate((b) => {
    const style = getComputedStyle(b)
    return { focused: document.activeElement === b, outline: `${style.outlineStyle} ${style.outlineWidth}` }
  })
  check(where, 'keyboard focus shows a ring', ring.focused && ring.outline.startsWith('solid'), JSON.stringify(ring))
  check(where, 'a press goes nowhere', !page.url().includes('#') && new URL(page.url()).pathname === '/', page.url())
  await context.close()

  // Reduced motion: the button is there and harmless, and nothing moves.
  const calm = await openApp(browser, viewport, 'reduce')
  const calmButton = markButton(calm.page)
  if (viewport.phone) await calmButton.tap()
  else await calmButton.click()
  check(`${where} reduced motion`, 'a press moves nothing', (await playing(calm.page)) === 0)
  const calmClass = await calmButton.evaluate((b) => b.querySelector('g').getAttribute('class'))
  check(`${where} reduced motion`, 'and adds no animation class', !calmClass, `${calmClass}`)
  await calm.context.close()
}

/** Pressing during the once-per-open opening is ignored, and the opening still ends and clears. */
async function checkPressDuringOpening(
  browser,
  engine,
) {
  const where = `${engine} 375x812 during the opening`
  console.log(`\n${where}`)
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true })
  const page = await context.newPage()
  await page.goto(`${BASE}/`)
  const button = markButton(page)
  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll(`button[aria-label="${label}"]`)]
        .find((b) => b.offsetParent)
        ?.getAnimations({ subtree: true }).length > 0,
    LABEL,
    { timeout: 20000 },
  )
  const before = await button.evaluate((b) => b.getAnimations({ subtree: true }).map((a) => a.startTime))
  await button.evaluate((b) => b.click())
  const during = await button.evaluate((b) => ({
    starts: b.getAnimations({ subtree: true }).map((a) => a.startTime),
    swing: b.querySelector('g').getAttribute('class') ?? '',
  }))
  check(
    where,
    'a press during the opening changes nothing',
    JSON.stringify(before) === JSON.stringify(during.starts) && !/replay/.test(during.swing),
    JSON.stringify({ before, during }),
  )
  await settles(page)
  const after = await button.evaluate((b) => b.querySelector('g').getAttribute('class'))
  check(where, 'the opening still ends and leaves no class', !after, `${after}`)
  await context.close()
}

async function main() {
  if (await answers()) throw new Error(`Something already answers on ${BASE}; set CAPTURE_PORT to a free port.`)
  const dev = startDev()
  try {
    await waitForServer()
    for (const engine of ENGINES) {
      const browser = await LAUNCH[engine].launch()
      try {
        for (const viewport of VIEWPORTS) await checkPress(browser, engine, viewport)
        await checkPressDuringOpening(browser, engine)
      } finally {
        await browser.close()
      }
    }
  } finally {
    stopDev(dev)
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed:`)
    for (const f of failures) console.error(`  - ${f}`)
    process.exit(1)
  }
  console.log('\nPressing the mark OK')
}

main().catch((err) => {
  console.error(err.message ?? err)
  process.exit(1)
})
