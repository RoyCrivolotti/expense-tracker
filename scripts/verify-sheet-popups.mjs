#!/usr/bin/env node
/**
 * Playwright check of the pop-ups a sheet opens over itself (a date, month, flag or label picker): with one open, Tab and
 * Shift+Tab stay inside it, Escape closes it and leaves the sheet open, and Tab then moves on through the sheet. A pop-up
 * traps focus as the sheet does, so a sheet that does not stand its own trap down while one is open has two traps pulling
 * focus back into their own boxes on every Tab.
 *
 * The sheets are not listed here. Every sheet the fit check walks (`scripts/fit/screens.mjs`, which its own test keeps
 * complete) is opened, and each button in it that says it opens a dialog (`aria-haspopup="dialog"`) is tried, so a new
 * sheet with a pop-up is checked without anyone adding it. Pop-ups a sheet shows only after a choice are brought out first
 * (`REVEAL`), and the sheets known to have pop-ups must each turn up at least one (`EXPECTED`), so a walk that stopped
 * finding them fails rather than passing on nothing.
 *
 * Starts its own dev server on CAPTURE_PORT (5173 unless set), with DOCS_CAPTURE=1 so it has the seeded demo data and
 * nothing real. ENGINES picks the browsers (chromium and webkit unless set), and POPUP_SCREENS some of the walk's screens
 * by id (`POPUP_SCREENS=transactions-filters,add-expense`). Exits 1 and says what was seen if anything
 * fails.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCREENS } from './fit/screens.mjs'
import { openingGone } from './openingGone.mjs'
import { useSafariTab } from './safariTab.mjs'
import { helpers, prepareWalk } from './verify-fit.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const ONLY = process.env.POPUP_SCREENS?.split(',') ?? null
const wanted = (id) => ONLY === null || ONLY.includes(id)

/** The fit walk's steps open its sheets on a phone, so the check runs on one. */
const PHONE = { name: '393x852', width: 393, height: 852 }

/** The payment sheet opened for another type has the same pop-ups as for an expense. */
const SAME_AS_ANOTHER = new Set(['add-income', 'add-invest', 'add-withdraw', 'add-refund'])

/** The sheets with pop-ups, by the fit walk's screen id. Each must turn up at least one pop-up button. */
const EXPECTED = [
  'add-expense',
  'add-multiple',
  'to-review',
  'edit-transaction',
  'transactions-filters',
  'transactions-edit-selected',
  'transactions-record-reimbursement',
  'goals-start-later',
  'statement-payment',
  'transactions-edit-plan',
]

/** Pop-up buttons a sheet draws only after a choice: the filters' own dates, and the fields bulk edit changes. */
const REVEAL = {
  'transactions-filters': async (sheet) => {
    await sheet.getByRole('radio', { name: 'Custom', exact: true }).click()
  },
  'transactions-edit-selected': async (sheet) => {
    for (const name of ['Date', 'Budget month', 'Flag', 'Labels']) {
      const tick = sheet.getByRole('checkbox', { name, exact: true })
      if ((await tick.count()) && !(await tick.first().isChecked())) await tick.first().check()
    }
  },
}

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

const DIALOGS = '[role="dialog"], [role="alertdialog"]'

/** Where focus is, told by the dialog it sits in: its index among the open ones, or -1 outside them all. */
async function focusIn(page) {
  return page.evaluate((selector) => {
    const open = [...document.querySelectorAll(selector)]
    const active = document.activeElement
    const at = open.findIndex((d) => d.contains(active))
    const name = (active?.getAttribute('aria-label') ?? active?.textContent ?? active?.tagName ?? '').trim()
    return { at, count: open.length, name: name.replace(/\s+/g, ' ').slice(0, 40) }
  }, DIALOGS)
}

/** The visible, enabled buttons in the top dialog that open a dialog of their own, by their place among those buttons. */
async function popupButtons(page) {
  return page.evaluate((selector) => {
    const top = [...document.querySelectorAll(selector)].pop()
    if (!top) return []
    return [...top.querySelectorAll('button[aria-haspopup="dialog"]:not([disabled])')]
      .filter((b) => b.getClientRects().length > 0 && b.closest('[hidden], [inert]') === null)
      .map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40))
  }, DIALOGS)
}

async function pressTabs(
  page,
  shift,
  times,
) {
  const seen = []
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab')
    // The pull-back that brings focus home runs a tick after the key, so read focus once it has had its turn.
    await page.waitForTimeout(80)
    seen.push(await focusIn(page))
  }
  return seen
}

async function tryPopup(
  page,
  where,
  index,
  label,
) {
  const sheet = page.locator(DIALOGS).last()
  const button = sheet.locator('button[aria-haspopup="dialog"]:not([disabled])').filter({ visible: true }).nth(index)
  await button.scrollIntoViewIfNeeded()
  await button.click()
  await page.waitForTimeout(350)
  const opened = await focusIn(page)
  const before = opened.count - 1
  const at = `${where} › ${label}`
  check(at, 'the button opens a pop-up over the sheet', opened.count >= 2, `${opened.count} dialog(s) open`)
  if (opened.count < 2) return true
  for (const shift of [false, true]) {
    const seen = await pressTabs(page, shift, 4)
    const out = seen.find((s) => s.at !== s.count - 1)
    check(
      at,
      `${shift ? 'Shift+Tab' : 'Tab'} stays inside the open pop-up`,
      !out,
      out ? `focus went to "${out.name}" (${out.at < 0 ? 'outside every dialog' : 'the sheet'})` : '',
    )
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  const after = await focusIn(page)
  check(
    at,
    'Escape closes the pop-up and leaves the sheet open',
    after.count === before,
    `${after.count} dialog(s) open`,
  )
  if (after.count < before) return false
  const from = after.name
  const [next] = await pressTabs(page, false, 1)
  check(
    at,
    'Tab then moves on through the sheet',
    next.at === next.count - 1 && next.count === before,
    `focus went to "${next.name}" from "${from}"`,
  )
  return true
}

async function checkScreen(
  page,
  screen,
  where,
  found,
) {
  const h = helpers(page)
  try {
    await screen.open(h)
    await page.waitForTimeout(400)
  } catch (error) {
    console.log(`  skip ${where}: did not open (${String(error).split('\n')[0]})`)
    return
  }
  const reveal = REVEAL[screen.id]
  if (reveal) await reveal(page.locator(DIALOGS).last())
  await page.waitForTimeout(200)
  const labels = await popupButtons(page)
  found.set(screen.id, (found.get(screen.id) ?? 0) + labels.length)
  for (const [index, label] of labels.entries()) {
    try {
      // A pop-up whose Escape took the sheet with it leaves nothing to try the next one in.
      if (!(await tryPopup(page, where, index, label))) return
    } catch (error) {
      check(`${where} › ${label}`, 'the pop-up can be tried', false, String(error).split('\n')[0])
      return
    }
  }
}

async function run(engineName) {
  const playwright = await import('playwright')
  const browser = await playwright[engineName].launch()
  const found = new Map()
  try {
    const context = await browser.newContext({
      viewport: { width: PHONE.width, height: PHONE.height },
      isMobile: true,
      hasTouch: true,
      locale: 'en-GB',
      reducedMotion: 'reduce',
    })
    // The walk's own day and answers, so the sheets it reaches through the To review card open here too.
    await prepareWalk(context)
    // Safari's Tab passes buttons by and so leaves a sheet from its last field, which the trap must answer.
    await useSafariTab(context, engineName)
    const page = await context.newPage()
    // A screen the walk cannot open on this phone is passed over; it should not hold the run for long.
    page.setDefaultTimeout(8000)
    for (const screen of SCREENS.filter((s) => s.scope === 'dialog' && !SAME_AS_ANOTHER.has(s.id) && wanted(s.id))) {
      await page.goto(`${BASE}/`)
      await page.waitForSelector('text=Recent activity', { timeout: 30000 })
      await openingGone(page)
      await checkScreen(page, screen, `${engineName} ${PHONE.name} ${screen.id}`, found)
    }
    await context.close()
  } finally {
    await browser.close()
  }
  for (const id of EXPECTED.filter(wanted)) {
    check(
      `${engineName} ${id}`,
      'the sheet turns up at least one pop-up button',
      (found.get(id) ?? 0) > 0,
      'none found',
    )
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
console.log(`\nPop-ups in sheets OK (${measured} checks)`)
