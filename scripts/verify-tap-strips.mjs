#!/usr/bin/env node
/**
 * Playwright check that a tap in the strip between two controls goes to the one drawn nearer. Small controls take a tap
 * from an unseen area round them (`.reach` in `buttons.module.css`), and the fit check only asks that it is tall enough:
 * one that reaches too far takes taps meant for its neighbour, which matters most where a press acts at once.
 *
 * Each pair in `PAIRS` is one control over another. The strip between what is drawn of them is pressed from top to
 * bottom, a pixel at a time, and what each press lands on is written down without letting it act. No press may land on the
 * control that is further away. Where one of the two acts at once (`atOnce`), the presses that land on neither count too: a
 * phone's browser gives those to the control whose area is nearer, halfway between the two areas, so that point must also be
 * halfway between what is drawn.
 *
 * Starts its own dev server on CAPTURE_PORT (5173 unless set), with DOCS_CAPTURE=1 so it has the seeded demo data and
 * nothing real; the devices are invented here. ENGINES picks the browsers (chromium and webkit unless set). Exits 1 and says
 * what was seen if anything fails.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openingGone } from './openingGone.mjs'
import { helpers, prepareWalk } from './verify-fit.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')

const SMALL = { width: 320, height: 640 }
const PHONE = { width: 393, height: 852 }
const DESKTOP = { width: 1280, height: 900 }

/** How far from the middle a press may land on the wrong side, in px: boxes sit on fractions of one and WebKit rounds them. */
const SLACK = 1

const DEVICES = ['Phone', 'Tablet', 'Laptop'].map((label, i) => ({
  id: `d${i + 1}`,
  label,
  createdAt: `2026-10-0${i + 1}T09:00:00Z`,
  lastSentAt: null,
  lastStatus: null,
}))

const addMultiple = async (h) => {
  await h.btn('Add transaction').click()
  await h.dialog('New transaction').getByRole('button', { name: 'Add multiple' }).click()
  await h.dialog('Add multiple transactions').waitFor()
}

/** With `count` devices that have notifications on. */
const devices = (count) => async (h) => {
  await h.page.route('**/api/push-config', (route) => route.fulfill({ json: { publicKey: null } }))
  await h.page.route('**/api/push-subscriptions', (route) =>
    route.fulfill({ json: { devices: DEVICES.slice(0, count), settings: null } }),
  )
  await h.nav('Settings')
  await h.tab('Capture').click()
  await h.page
    .getByRole('button', { name: /^Turn off / })
    .nth(count - 1)
    .waitFor()
}
const turnOff = (index) => (h) => h.page.getByRole('button', { name: /^Turn off / }).nth(index)

const PAIRS = [
  {
    name: 'a payment’s category, then the cross that removes it',
    open: addMultiple,
    above: (h) => h.topDialog().getByRole('combobox', { name: 'Category', exact: true }).first(),
    below: (h) => h.btn('Remove this transaction').first(),
    atOnce: true,
  },
  {
    name: 'the cross that removes a payment, then Add transaction',
    open: addMultiple,
    above: (h) => h.btn('Remove this transaction').first(),
    below: (h) => h.topDialog().getByRole('button', { name: 'Add transaction' }).first(),
    atOnce: true,
  },
  ...[
    [2, 0],
    [3, 0],
    [3, 1],
  ].map(([count, index]) => ({
    name: `Turn off for device ${index + 1} of ${count}, then for the next`,
    open: devices(count),
    above: turnOff(index),
    below: turnOff(index + 1),
    atOnce: true,
  })),
  {
    name: 'an account’s kind, then its Active box',
    open: async (h) => {
      await h.nav('Settings')
      await h.tab('Setup').click()
      await h.page.locator('button[class*="_editBtn_"]').first().click()
    },
    above: (h) => h.topDialog().getByRole('combobox').last(),
    below: (h) => h.topDialog().locator('label', { has: h.page.getByRole('checkbox', { name: 'Active' }) }),
  },
  {
    name: 'the number of instalments, then Split it evenly',
    open: async (h) => {
      await h.btn('Add transaction').click()
      await h.dialog('New transaction').getByRole('button', { name: 'No plan' }).click()
      await h.topDialog().getByRole('button', { name: 'New plan' }).click()
    },
    above: (h) => h.topDialog().getByRole('spinbutton', { name: 'Total installments' }),
    below: (h) => h.topDialog().locator('label', { has: h.page.getByRole('checkbox', { name: /Split it evenly/ }) }),
    sizes: [PHONE, DESKTOP],
  },
]

const failures = []
let measured = 0

/** `detail` is only read when the check fails, and says what was seen instead. */
function check(
  where,
  what,
  ok,
  detail = '',
) {
  measured++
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

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    if (await answers()) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`The dev server did not answer on ${BASE}`)
}

/** Writes down what each press lands on, and stops it there. */
async function holdPresses(
  page,
  above,
  below,
) {
  await page.evaluate(
    ([over, under]) => {
      const landed = (event) => {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (event.type !== 'click') return
        const on = event.target
        window.pressedOn = over.contains(on) ? 'above' : under.contains(on) ? 'below' : 'neither'
      }
      for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'])
        window.addEventListener(type, landed, { capture: true })
    },
    [await above.elementHandle(), await below.elementHandle()],
  )
}

async function press(
  page,
  x,
  y,
) {
  await page.evaluate(() => {
    window.pressedOn = 'neither'
  })
  await page.mouse.click(x, y)
  return page.evaluate(() => window.pressedOn)
}

async function checkPair(
  page,
  pair,
  where,
) {
  const h = helpers(page)
  await pair.open(h)
  const above = pair.above(h)
  const below = pair.below(h)
  await below.waitFor()
  await below.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(400)
  const over = await above.boundingBox()
  const under = await below.boundingBox()
  const top = over.y + over.height
  const height = under.y - top
  const left = Math.max(over.x, under.x)
  const right = Math.min(over.x + over.width, under.x + under.width)
  if (height < 2 || right - left < 2) {
    check(where, 'one is over the other, with a strip between', false, `${height}px apart, ${right - left}px shared`)
    return
  }
  await holdPresses(page, above, below)
  // A label that lets presses through leaves the strip to its neighbour, so no press would land on the wrong one.
  const own = {
    above: await press(page, over.x + over.width / 2, over.y + over.height / 2),
    below: await press(page, under.x + under.width / 2, under.y + under.height / 2),
  }
  check(
    where,
    'a press on either lands on it',
    own.above === 'above' && own.below === 'below',
    `on the first one it lands on ${own.above}, on the second on ${own.below}`,
  )
  const x = (left + right) / 2
  const middle = height / 2
  // Every pixel, and just past the slack on each side of the middle, where an area that reaches too far shows first.
  const depths = [...Array(Math.ceil(height)).keys()]
    .map((n) => n + 0.25)
    .concat(middle - SLACK - 0.1, middle + SLACK + 0.1)
    .filter((d) => d < height)
    .sort((a, b) => a - b)
  const presses = []
  for (const depth of depths) presses.push({ depth, on: await press(page, x, top + depth) })

  const wrong = presses.filter(
    ({ depth, on }) => (on === 'below' && depth < middle - SLACK) || (on === 'above' && depth > middle + SLACK),
  )
  check(
    where,
    'no press lands on the one that is further away',
    wrong.length === 0,
    `middle at ${middle.toFixed(1)}px; ${wrong.map(({ depth, on }) => `${depth.toFixed(1)}px on the one ${on}`).join(', ')}`,
  )
  if (!pair.atOnce) return
  const lastAbove = Math.max(0, ...presses.filter((p) => p.on === 'above').map((p) => p.depth))
  const firstBelow = Math.min(height, ...presses.filter((p) => p.on === 'below').map((p) => p.depth))
  const split = (lastAbove + firstBelow) / 2
  check(
    where,
    'a phone splits what is left between them where they are equally near',
    Math.abs(split - middle) <= SLACK,
    `it splits at ${split.toFixed(1)}px of ${height.toFixed(1)}px`,
  )
}

async function run(engineName) {
  const playwright = await import('playwright')
  const browser = await playwright[engineName].launch()
  try {
    for (const pair of PAIRS) {
      for (const viewport of pair.sizes ?? [SMALL, PHONE]) {
        const context = await browser.newContext({ viewport, locale: 'en-GB', reducedMotion: 'reduce' })
        await prepareWalk(context)
        // The list of devices is only read by a browser that can be sent a notification, which a headless one may not be.
        await context.addInitScript(() => {
          window.PushManager ??= class {}
          window.Notification ??= class {}
        })
        const page = await context.newPage()
        page.setDefaultTimeout(15000)
        const where = `${engineName} ${viewport.width}px: ${pair.name}`
        try {
          await page.goto(`${BASE}/`)
          await page.waitForSelector('text=Recent activity', { timeout: 30000 })
          await openingGone(page)
          await checkPair(page, pair, where)
        } catch (error) {
          check(where, 'the two can be pressed', false, String(error).split('\n')[0])
        }
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
}

const dev = (await answers()) ? null : startDev()
try {
  if (!dev) throw new Error(`Something already answers on ${BASE}; set CAPTURE_PORT to a free port.`)
  await waitForServer()
  for (const engine of ENGINES) {
    console.log(`\n${engine}`)
    await run(engine)
  }
} finally {
  stopDev(dev)
}

if (failures.length) {
  console.error(`\n${failures.length} of ${measured} checks failed:`)
  for (const failure of failures) console.error(`  ${failure}`)
  process.exit(1)
}
console.log(`\nTaps between two controls OK (${measured} checks)`)
