#!/usr/bin/env node
/**
 * Playwright check of every sheet with text fields, on a phone with the keyboard up: its header with Close stays on
 * screen, the field being typed in is in sight below it, and its main button can still be scrolled to. The payment
 * sheet in every way it opens (adding one, editing one, adding several, an installment plan), editing several at once,
 * adding a category or an account, editing a category, an account, a flag, a label, an installment plan or the opening
 * balances, the filters, starting a copy of a plan later, recording a reimbursement, and each step of running setup
 * again. Adding a flag or a label is the same form as editing one, and the To review card's sheets have their own
 * keyboard checks in `verify-review-card.mjs`.
 *
 * A headless browser draws no keyboard. As in `verify-review-card.mjs`, the window is cut to the room a keyboard
 * leaves and the page is marked the way `useKeyboardOpen` marks it on a phone. What only a phone shows is not
 * measured here: how iOS pans the visible area under the keyboard, and the status bar the sheet stays below.
 *
 * Starts its own dev server on CAPTURE_PORT (5173 unless set), with DOCS_CAPTURE=1 so it has the seeded demo data and
 * nothing real. ENGINES picks the browsers (chromium and webkit unless set), and SHEET_CASES some cases by a pattern on
 * their names (`SHEET_CASES='label|setup'`). Exits 1 and says what was measured if
 * anything fails.
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = process.env.CAPTURE_PORT ?? '5173'
const BASE = `http://127.0.0.1:${PORT}`
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',')
const ONLY = process.env.SHEET_CASES ? new RegExp(process.env.SHEET_CASES) : null
const chosen = (c) => ONLY === null || ONLY.test(c.name)

/**
 * Phones, and the height left to the sheet with the keyboard up: what the keyboard leaves less the status bar. The
 * 393pt iPhone's is what a screenshot from one showed; the others are 48% of the screen, as measured in the iOS 27
 * simulator for `verify-review-card.mjs`.
 */
const PHONES = [
  { name: '393x852', width: 393, height: 852, keyboardUp: 390 },
  { name: '375x667', width: 375, height: 667, keyboardUp: 320 },
  { name: '320x568', width: 320, height: 568, keyboardUp: 273 },
]

const failures = []
let measured = 0

/** `detail` is only read when the check fails, and says what was measured instead. */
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

const px = (n) => `${Math.round(n * 10) / 10}px`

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

/** The Transactions tab of the demo instance, on a phone, motion off. */
async function openList(
  browser,
  phone,
) {
  const context = await browser.newContext({
    viewport: { width: phone.width, height: phone.height },
    deviceScaleFactor: 2,
    locale: 'en-GB',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  await page.goto(BASE)
  await page.getByRole('button', { name: 'Transactions' }).first().click()
  return { context, page }
}

/** Cuts the window to what the keyboard leaves and marks the page, after the field has taken focus. */
async function keyboardUp(
  page,
  phone,
) {
  await page.setViewportSize({ width: phone.width, height: phone.keyboardUp })
  await page.waitForTimeout(150)
  await page.evaluate(() => document.documentElement.toggleAttribute('data-keyboard-open', true))
  await page.waitForTimeout(400)
}

/** Where a thing is against the visible window, and whether a tap at its middle reaches it rather than what covers it. */
function placeOf(
  page,
  locator,
) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return { top: r.top, bottom: r.bottom, height: innerHeight, onTop: el === hit || el.contains(hit) }
  })
}

const inSight = (p) => p.top >= -0.5 && p.bottom <= p.height + 0.5 && p.onTop

/**
 * The sheet opened by `open`, with `field` focused and the keyboard up: Close and the field in sight together, the
 * field and its caption below the header, and `save` reached by scrolling the sheet to its end.
 */
async function checkSheet(
  browser,
  phone,
  { name, open, field, save, from },
) {
  const where = `${phone.name} ${name}, keyboard up`
  const { context, page } = await openList(browser, phone)
  await open(page)
  const sheet = page.getByRole('dialog').last()
  await sheet.waitFor()
  await page.waitForTimeout(300)
  const target = field(sheet)
  // `from` is the field the keyboard's next arrow comes from: focused first, with the keyboard up, then the target.
  await (from ? from(sheet) : target).focus()
  await keyboardUp(page, phone)
  if (from) {
    await target.focus()
    await page.waitForTimeout(400)
  }

  const close = sheet.getByRole('button', { name: 'Close', exact: true })
  const closeAt = await placeOf(page, close)
  check(
    where,
    'Close is on screen and can be tapped',
    inSight(closeAt),
    `at ${px(closeAt.top)}..${px(closeAt.bottom)} of ${px(closeAt.height)}, on top ${closeAt.onTop}`,
  )
  const title = await placeOf(page, sheet.getByRole('heading').first())
  check(
    where,
    'the title is on screen',
    title.top >= -0.5 && title.bottom <= title.height,
    `at ${px(title.top)}..${px(title.bottom)}`,
  )
  const fieldAt = await placeOf(page, target)
  check(
    where,
    'the field being typed in is in sight',
    inSight(fieldAt),
    `at ${px(fieldAt.top)}..${px(fieldAt.bottom)} of ${px(fieldAt.height)}, on top ${fieldAt.onTop}`,
  )
  // The caption as well as the field: a field just below the header can still have its caption under it.
  const caption = await target.evaluate((el) => {
    const sheetEl = el.closest('[role="dialog"]')
    const header = sheetEl.querySelector('[data-sheet-header]').getBoundingClientRect()
    // The field the keyboard's up arrow goes to, as useFieldReveal finds it.
    const stops = [
      ...sheetEl.querySelectorAll(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]), textarea',
      ),
    ].filter((f) => !f.disabled && f.getClientRects().length > 0)
    const above = stops[stops.indexOf(el) - 1]
    /** The box of the field above, and whether it and the focused field can both fit between the header and the sheet's foot. */
    function tallBox(
      box,
      focused,
      sheetNode,
      headerBottom,
    ) {
      const b = box.getBoundingClientRect()
      const room = sheetNode.getBoundingClientRect().bottom - headerBottom
      return { boxTop: b.top, boxBottom: b.bottom, bothFit: focused.getBoundingClientRect().bottom - b.top <= room }
    }
    const r = above?.getBoundingClientRect()
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    return {
      top: (el.closest('label') ?? el).getBoundingClientRect().top,
      header: header.bottom,
      // A field taller than usual (the large amount) is shown whole, box and all, below the header, so the keyboard's
      // arrows can reach it (useFieldReveal); wholly under it only where it and this field cannot both fit.
      aboveTall: r ? r.height > 3 * rem : false,
      aboveMiddle: r ? r.top + r.height / 2 : null,
      ...(above ? tallBox(above.closest('label') ?? above, el, sheetEl, header.bottom) : {}),
    }
  })
  check(
    where,
    'the field and its caption are below the header',
    caption.top >= caption.header - 0.5,
    `caption at ${px(caption.top)}, header ends at ${px(caption.header)}`,
  )
  if (caption.aboveMiddle !== null && !caption.aboveTall)
    check(
      where,
      "the field above keeps its middle below the header, for the keyboard's up arrow",
      caption.aboveMiddle >= caption.header,
      `its middle at ${px(caption.aboveMiddle)}, header ends at ${px(caption.header)}`,
    )
  if (caption.aboveTall)
    check(
      where,
      caption.bothFit
        ? "the tall field above is wholly in sight below the header, for the keyboard's up arrow"
        : 'the tall field above, which cannot fit with this one, is wholly under the header, never sliced',
      caption.bothFit ? caption.boxTop >= caption.header - 0.5 : caption.boxBottom <= caption.header + 0.5,
      `its box ${px(caption.boxTop)} to ${px(caption.boxBottom)}, header ends at ${px(caption.header)}`,
    )
  const sheetAt = await sheet.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, height: innerHeight, scrolls: el.scrollHeight > el.clientHeight }
  })
  check(
    where,
    'the sheet is inside the window',
    sheetAt.top >= -0.5 && sheetAt.bottom <= sheetAt.height + 0.5,
    `at ${px(sheetAt.top)}..${px(sheetAt.bottom)} of ${px(sheetAt.height)}`,
  )

  // Down to the end, as a finger would scroll it: the main button is there, and the header has stayed.
  const before = await sheet.evaluate((el) => el.scrollTop)
  await sheet.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await page.waitForTimeout(150)
  const after = await sheet.evaluate((el) => el.scrollTop)
  check(
    where,
    'the sheet scrolls',
    !sheetAt.scrolls || after > before || after > 0,
    `scrollTop ${before} then ${after}`,
  )
  // A sheet with no main button (the filters apply as they change) has only Close to keep in sight.
  if (save) {
    const saveAt = await placeOf(page, save(sheet))
    check(
      where,
      'the main button is in sight at the end',
      inSight(saveAt),
      `at ${px(saveAt.top)}..${px(saveAt.bottom)} of ${px(saveAt.height)}, on top ${saveAt.onTop}`,
    )
  }
  // Above the header there may be the grab handle and the sheet's own colour, never a field passing under it.
  const above = await sheet.evaluate((el) => {
    const top = el.getBoundingClientRect().top + el.clientTop
    const head = el.querySelector('[data-sheet-header]')
    const header = head.getBoundingClientRect()
    const seen = new Set()
    for (let y = top + 1; y < header.top; y += 2) {
      for (const x of [header.left + 24, header.left + header.width / 2, header.right - 24]) {
        const hit = document.elementFromPoint(x, y)
        if (hit && hit !== el && !head.contains(hit) && hit.getAttribute('aria-hidden') !== 'true')
          seen.add(hit.tagName.toLowerCase())
      }
    }
    return { gap: header.top - top, seen: [...seen] }
  })
  check(
    where,
    'nothing but the sheet shows above the header',
    above.seen.length === 0,
    `${px(above.gap)} above it shows ${above.seen.join(', ')}`,
  )
  const closeEnd = await placeOf(page, close)
  check(
    where,
    'Close is still on screen at the end',
    inSight(closeEnd),
    `at ${px(closeEnd.top)}..${px(closeEnd.bottom)}, on top ${closeEnd.onTop}`,
  )
  await context.close()
}

const addNew = (page) => page.getByRole('button', { name: 'Add transaction', exact: true }).first().click()
/** An expense from the demo data, opened for editing. */
const editOne = (page) => page.getByText('Dining out').first().click()
const amount = (sheet) => sheet.getByRole('textbox', { name: /^Amount/ }).first()
const description = (sheet) =>
  sheet
    .getByRole('combobox', { name: 'Description' })
    .or(sheet.getByRole('textbox', { name: 'Description' }))
    .first()
const submit = (sheet) => sheet.locator('button[type="submit"]').filter({ visible: true }).first()

/** The first field a person types in, whatever it is called. */
const firstField = (sheet) =>
  sheet
    .locator(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]):not([type="color"]), textarea',
    )
    .filter({ visible: true })
    .first()

async function openFilters(page) {
  await page.getByRole('button', { name: 'Transactions' }).first().click()
  await page
    .getByRole('button', { name: /Filters/ })
    .first()
    .click()
}

/** Settings, on its Setup tab. */
async function setup(page) {
  await page
    .getByRole('button', { name: /Settings$/ })
    .first()
    .click()
  await page.getByRole('tab', { name: 'Setup', exact: true }).click()
}

/** The demo's first flag made one you are paid back for, so the Flagged sheet offers Record reimbursement. */
async function reimbursableFlag(page) {
  await setup(page)
  await page.getByRole('button', { name: 'Manage flags' }).click()
  await page.getByRole('dialog').last().getByRole('button', { name: /^Edit/ }).first().click()
  const editor = page.getByRole('dialog').last()
  const toggle = editor.getByRole('checkbox').or(editor.getByRole('switch')).first()
  if (!(await toggle.isChecked())) await toggle.click({ force: true })
  await editor.getByRole('button', { name: /^Save/ }).click()
  await page.waitForTimeout(400)
  for (let open = await page.getByRole('dialog').count(); open > 0; open--) {
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
}

const CASES = [
  { name: 'editing a payment, Amount', open: editOne, field: amount, save: submit },
  { name: 'editing a payment, Description', open: editOne, field: description, save: submit },
  { name: 'adding a payment, Amount', open: addNew, field: amount, save: submit },
  { name: 'adding a payment, Description', open: addNew, field: description, save: submit },
  {
    name: 'editing a payment, Description by the arrow',
    open: editOne,
    field: description,
    save: submit,
    from: amount,
  },
  { name: 'adding a payment, Description by the arrow', open: addNew, field: description, save: submit, from: amount },
  {
    name: 'adding several, a row amount',
    open: async (page) => {
      await addNew(page)
      await page
        .getByRole('button', { name: 'Add multiple' })
        .or(page.getByRole('tab', { name: 'Add multiple' }))
        .click()
    },
    field: (sheet) => sheet.getByLabel('Amount', { exact: true }).filter({ visible: true }).first(),
    save: (sheet) => sheet.getByRole('button', { name: /^Add \d+ transactions?$/ }),
  },
  {
    name: 'an installment plan, Total installments',
    open: async (page) => {
      await addNew(page)
      await page.getByRole('button', { name: /no plan/i }).click()
      await page.getByRole('button', { name: 'New plan' }).click()
    },
    field: (sheet) => sheet.getByLabel('Total installments'),
    save: submit,
  },
  // Three other sheets with text fields, which share the payment sheet's header and field placement.
  {
    name: 'adding a category, its name',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: '+ Add category' }).click()
    },
    field: (sheet) => sheet.getByRole('textbox').first(),
    save: (sheet) => sheet.getByRole('button', { name: /^Add category$/ }),
  },
  {
    name: 'starting a copy of a plan later, its name',
    open: async (page) => {
      await page
        .getByRole('button', { name: /Goals$/ })
        .first()
        .click()
      await page
        .getByRole('button', { name: /^Start a copy later/ })
        .first()
        .click()
    },
    field: (sheet) => sheet.getByRole('textbox').first(),
    save: (sheet) => sheet.getByRole('button', { name: /^Create scenario$/ }),
  },
  {
    name: 'recording a reimbursement, its amount',
    open: async (page) => {
      await reimbursableFlag(page)
      await page.getByRole('button', { name: 'Transactions' }).first().click()
      await page
        .getByRole('button', { name: /^Flagged/ })
        .first()
        .click()
      await page.evaluate(() => {
        for (const group of document.querySelectorAll('details')) group.open = true
      })
      await page.getByRole('button', { name: 'Record reimbursement' }).first().click()
    },
    field: (sheet) => sheet.getByRole('textbox').first(),
    save: (sheet) => sheet.getByRole('button', { name: /^Record / }),
  },
  // The other sheets with text fields, which share the header and field placement through the shared sheet.
  { name: 'filters, the lowest amount', open: openFilters, field: firstField },
  {
    name: 'adding an account, its name',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: /^\+ Add account/ }).click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Add account$/ }),
  },
  {
    name: 'editing a category, its name',
    open: async (page) => {
      await setup(page)
      await page
        .getByRole('button', { name: /^Edit$/ })
        .first()
        .click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Save category$/ }),
  },
  {
    name: 'editing a flag, its name',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: 'Manage flags' }).click()
      await page.getByRole('dialog').last().getByRole('button', { name: /^Edit/ }).first().click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Save flag$/ }),
  },
  {
    name: 'editing opening balances, the cash',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: 'Edit balances' }).click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Save balances$/ }),
  },
  {
    name: 'running setup again, the month start',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: /setup again/i }).click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Continue$/ }),
  },
  {
    name: 'running setup again, what you spend on',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: /setup again/i }).click()
      await page.getByRole('dialog').last().getByRole('button', { name: 'Continue', exact: true }).click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Continue$/ }),
  },
  {
    name: 'running setup again, where you pay from',
    open: async (page) => {
      await setup(page)
      await page.getByRole('button', { name: /setup again/i }).click()
      for (let step = 0; step < 2; step++) {
        await page.getByRole('dialog').last().getByRole('button', { name: 'Continue', exact: true }).click()
      }
      // A run after the first offers a new account rather than asking for one, so its name field waits for this tick.
      const another = page.getByRole('dialog').last().getByRole('checkbox', { name: 'Add another debit account' })
      if ((await another.count()) && !(await another.isChecked())) await another.check()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Finish setup$/ }),
  },
  {
    name: 'editing an account, its name',
    open: async (page) => {
      await setup(page)
      await page.locator('button[class*="_editBtn_"]').first().click()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Save account$/ }),
  },
  {
    name: 'editing an installment plan, its description',
    open: async (page) => {
      await page.getByRole('button', { name: 'Transactions' }).first().click()
      await page.getByRole('button', { name: 'Plans', exact: true }).first().click()
      await page.getByRole('dialog', { name: 'Plans' }).getByRole('button', { name: 'Manage plans' }).click()
      await page
        .getByRole('dialog', { name: 'Installment plans' })
        .getByRole('button', { name: 'Edit', exact: true })
        .first()
        .click()
    },
    field: (sheet) => sheet.getByLabel('Description'),
    save: (sheet) => sheet.getByRole('button', { name: /^Save plan$/ }),
  },
  {
    name: 'editing a label, its name',
    open: async (page) => {
      // The demo has no labels, so one is added first, then opened again to edit.
      await setup(page)
      await page.getByRole('button', { name: '+ Add label' }).first().click()
      const sheet = page.getByRole('dialog').last()
      await sheet.getByRole('button', { name: '+ Add label' }).click()
      await firstField(sheet).fill('Trip')
      await sheet.getByRole('button', { name: 'Add label', exact: true }).click()
      await sheet.getByRole('button', { name: 'Edit', exact: true }).first().click()
      await page.getByRole('heading', { name: 'Edit Trip' }).waitFor()
    },
    field: firstField,
    save: (sheet) => sheet.getByRole('button', { name: /^Save label$/ }),
  },
  {
    name: 'editing several at once, the description',
    open: async (page) => {
      await page.getByRole('button', { name: 'Transactions' }).first().click()
      await page.getByRole('button', { name: 'Select', exact: true }).first().click()
      await page.locator('label').filter({ hasText: 'Weekly shop' }).first().click()
      await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
      const sheet = page.getByRole('dialog', { name: 'Edit selected' })
      await sheet.getByRole('checkbox', { name: 'Description', exact: true }).check()
    },
    field: (sheet) => sheet.getByPlaceholder('e.g. Netflix'),
    save: (sheet) => sheet.getByRole('button', { name: 'Apply changes' }),
  },
]

async function main() {
  if (await answers()) throw new Error(`Something already answers on ${BASE}; set CAPTURE_PORT to a free port.`)
  const dev = startDev()
  try {
    await waitForServer()
    const playwright = await import('playwright')
    for (const engine of ENGINES) {
      const browser = await playwright[engine].launch()
      try {
        console.log(`\n${engine}`)
        for (const phone of PHONES) for (const c of CASES.filter(chosen)) await checkSheet(browser, phone, c)
      } finally {
        await browser.close()
      }
    }
  } finally {
    stopDev(dev)
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} of ${measured} check(s) failed:`)
    for (const f of failures) console.error(`  - ${f}`)
    process.exit(1)
  }
  console.log(`\nSheets with the keyboard up OK (${measured} checks)`)
}

main().catch((err) => {
  console.error(err.message ?? err)
  process.exit(1)
})
