#!/usr/bin/env node
/**
 * Playwright check of every sheet with text fields, on a phone with the keyboard up: its header with Close stays on
 * screen, the field being typed in is in sight below it, and its main button can still be scrolled to. The payment
 * sheet in every way it opens (adding one, editing one, adding several, an installment plan), editing several at once,
 * adding a category or an account, editing a category, an account, a flag, a label, an installment plan or the opening
 * balances, the filters, starting a copy of a plan later, recording a reimbursement, and each step of running setup
 * again. Adding a flag or a label is the same form as editing one, and the To review card's sheets have their own
 * keyboard checks in `verify-review-card.mjs`. And of the suggestions under a description, in the four forms that have
 * them (a payment being edited, one being added, several being added, several edited at once): in sight above the
 * keyboard and below the header at every size, and on a computer, with Escape closing the list alone.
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

/** Also where the suggestions are checked: a wide phone, and a computer, which has no keyboard on the screen. */
const LIST_SCREENS = [
  { name: '430x932', width: 430, height: 932, keyboardUp: 447 },
  { name: '1280x800', width: 1280, height: 800 },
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

/** The Transactions tab of the demo instance, on a phone, motion off unless it is asked for. */
async function openList(
  browser,
  phone,
  { motion = false } = {},
) {
  const context = await browser.newContext({
    viewport: { width: phone.width, height: phone.height },
    deviceScaleFactor: 2,
    locale: 'en-GB',
    colorScheme: 'dark',
    reducedMotion: motion ? 'no-preference' : 'reduce',
  })
  const page = await context.newPage()
  await page.goto(BASE)
  await page.getByRole('button', { name: 'Transactions' }).first().click()
  return { context, page }
}

/** The longest a page is given to draw, so that one that has stopped is read as it is and fails. */
const DRAW_MS = 10_000

/** Waits for two frames: what the first sets off, such as a list fitted again as its sheet scrolls, is in the second. */
const drawn = (page) =>
  page.evaluate(
    (ms) =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)))
        setTimeout(done, ms)
      }),
    DRAW_MS,
  )

/**
 * Resizes the window and waits until the page has drawn at the new size. The app fits a sheet, and a list open in it, as
 * the page is drawn at its new size, and WebKit on a busy runner has gone 0.7s without drawing: what is measured before
 * that is never on the screen. It waits for the drawing and not for the fit, so a list that does not fit still fails.
 */
async function resizeTo(
  page,
  { width, height },
) {
  const now = page.viewportSize()
  if (now.width === width && now.height === height) return
  const resize = await page.evaluateHandle((ms) => {
    const seen = new Promise((done) => {
      addEventListener('resize', done, { once: true })
      setTimeout(done, ms)
    })
    return { seen }
  }, DRAW_MS)
  await page.setViewportSize({ width, height })
  await resize.evaluate(({ seen }) => seen.then(() => undefined))
  await drawn(page)
}

/** Cuts the window to what the keyboard leaves and marks the page, after the field has taken focus. */
async function keyboardUp(
  page,
  phone,
) {
  await resizeTo(page, { width: phone.width, height: phone.keyboardUp })
  await page.waitForTimeout(150)
  await page.evaluate(() => document.documentElement.toggleAttribute('data-keyboard-open', true))
  await page.waitForTimeout(400)
  await drawn(page)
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

/** How many suggestions a phone has to show without scrolling the list. */
const IN_SIGHT = 3
/** The one case with no room for that: the shortest phone, with the text at 150%, shows this many. */
const SHORTEST = { name: '320x568', text: 24, inSight: 2 }

/** A description with no space to break at, as a bank can send one. */
const LONG = `EXAMPLE${'LONGMERCHANTNAME'.repeat(5)}`

/** Where the open list is against the sheet, its header and the window, and what of its rows a tap would reach. */
function listPlace(sheet) {
  return sheet.evaluate((el) => {
    const list = el.querySelector('[role="listbox"]')
    if (!list) return null
    const box = list.getBoundingClientRect()
    const rows = [...list.children].map((row) => {
      const r = row.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      // The row's text, without the space under it.
      const foot = r.bottom - parseFloat(getComputedStyle(row).paddingBottom)
      return { whole: r.top >= box.top - 0.5 && foot <= box.bottom + 0.5 && hit === row, active: row.ariaSelected }
    })
    return {
      top: box.top,
      bottom: box.bottom,
      header: el.querySelector('[data-sheet-header]').getBoundingClientRect().bottom,
      foot: Math.min(el.getBoundingClientRect().bottom, innerHeight),
      whole: rows.filter((row) => row.whole).length,
      rows: rows.length,
      activeInSight: rows.some((row) => row.active === 'true' && row.whole),
      sideways: list.scrollWidth - list.clientWidth,
    }
  })
}

/** The suggestions of a payment being edited, with the text at 100, 125 and 150%. */
async function checkEditLists(
  browser,
  screen,
) {
  const { context, page } = await openList(browser, screen)
  const sheet = page.getByRole('dialog', { name: 'Edit transaction' })
  // One row takes the long name, so that it is among the suggestions of the next.
  await page
    .getByRole('button', { name: /Café brunch/ })
    .first()
    .click()
  await description(sheet).fill(LONG)
  await submit(sheet).click()
  // The message that the row was saved would lie over the list.
  await page.getByText('Transaction updated').waitFor()
  await page.getByText('Transaction updated').waitFor({ state: 'detached' })
  for (const text of [16, 20, 24]) {
    await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), text)
    await page
      .getByRole('button', { name: /Weekly shop/ })
      .first()
      .click()
    const inSightHere = screen.name === SHORTEST.name && text === SHORTEST.text ? SHORTEST.inSight : IN_SIGHT
    await checkEditList(
      page,
      sheet,
      { ...screen, inSightHere },
      `${screen.name} at ${(text / 16) * 100}% editing a payment, suggestions`,
    )
    await page.evaluate(() => document.documentElement.toggleAttribute('data-keyboard-open', false))
    await resizeTo(page, screen)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await sheet.waitFor({ state: 'detached' })
  }
  await context.close()
}

const enoughInSight = (
  list,
  screen,
) => list?.rows > IN_SIGHT && list.whole >= screen.inSightHere

/** The open list is wholly inside what the sheet shows, with enough of its rows and the field in sight. */
async function checkListInSight(
  page,
  sheet,
  box,
  screen,
  where,
) {
  const at = await listPlace(sheet)
  check(
    where,
    'the list is below the header and above the foot of what the sheet shows',
    at !== null && at.top >= at.header && at.bottom <= at.foot + 0.5,
    at && `${px(at.top)}..${px(at.bottom)}, header ends ${px(at.header)}, foot ${px(at.foot)}`,
  )
  check(
    where,
    `at least ${screen.inSightHere} suggestions are in sight`,
    enoughInSight(at, screen),
    `${at?.whole} of ${at?.rows}`,
  )
  const field = await placeOf(page, box)
  check(where, 'the field is whole, below the header', inSight(field) && field.top >= at?.header, JSON.stringify(field))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(100)
  check(
    where,
    'the arrow keys bring the last suggestion in sight',
    (await listPlace(sheet))?.activeInSight === true,
    JSON.stringify(await listPlace(sheet)),
  )
}

/**
 * The suggestions of a payment being edited: none until something is typed, then a list that is wholly inside what the
 * sheet shows, and a pick that changes the description and nothing else.
 */
async function checkEditList(
  page,
  sheet,
  screen,
  where,
) {
  const box = description(sheet)
  const others = () => sheet.locator('select').evaluateAll((all) => all.map((one) => one.value).join())
  const before = await others()
  await box.click()
  if (screen.keyboardUp) await keyboardUp(page, screen)
  check(where, 'no list for a description only looked at', (await listPlace(sheet)) === null)

  // A letter the long name has none of, so that every row is one line.
  await box.fill('s')
  await page.waitForTimeout(150)
  await checkListInSight(page, sheet, box, screen, where)

  await box.fill('longmerchant')
  await page.waitForTimeout(150)
  const long = await listPlace(sheet)
  check(where, 'a long name breaks instead of scrolling sideways', long?.sideways === 0, `${long?.sideways}px over`)

  await box.fill('s')
  await page.waitForTimeout(150)
  await sheet.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await page.waitForTimeout(100)
  const close = await placeOf(page, sheet.getByRole('button', { name: 'Close', exact: true }))
  if (screen.keyboardUp) check(where, 'Close is over the list as the sheet scrolls', inSight(close))
  await page.keyboard.press('Escape')
  check(where, 'Escape closes the list and not the sheet', (await listPlace(sheet)) === null && (await box.isVisible()))

  if (screen.keyboardUp) {
    await page.evaluate(() => document.documentElement.toggleAttribute('data-keyboard-open', false))
    await resizeTo(page, screen)
    // Emptied first: the box holds the same letter, and putting it in again would be no typing.
    await box.fill('')
    await box.fill('s')
    await keyboardUp(page, screen)
    const risen = await listPlace(sheet)
    check(
      where,
      'a list that was open as the keyboard came up is fitted above it',
      enoughInSight(risen, screen) && risen.bottom <= risen.foot + 0.5,
      JSON.stringify(risen),
    )
  }

  await box.fill('electric')
  await sheet.getByRole('option', { name: 'Electric bill' }).click()
  check(
    where,
    'a tap changes the description, keeps the category and account, and leaves the sheet open',
    (await box.inputValue()) === 'Electric bill' && (await others()) === before && (await listPlace(sheet)) === null,
    `${await box.inputValue()}, selects ${before} then ${await others()}`,
  )
}

/**
 * The other forms with suggestions under a description, whether closing one with text typed asks first, and how many
 * suggestions the shortest phone shows with the text at 150% (a title of three lines leaves "adding several" room for one).
 */
const LIST_FORMS = [
  {
    name: 'adding a payment',
    open: (page) => addNew(page),
    save: (sheet) => submit(sheet),
    asks: true,
    shortest: 2,
  },
  {
    name: 'adding several',
    open: (page) => addSeveral(page),
    save: (sheet) => sheet.getByRole('button', { name: /^Add \d+ transactions?$/ }),
    asks: true,
    shortest: 1,
  },
  {
    name: 'editing several at once',
    open: (page) => editSeveral(page),
    save: (sheet) => sheet.getByRole('button', { name: 'Apply changes' }),
    asks: false,
    shortest: 2,
  },
]

/** The suggestions of each other form, with the text at 100 and 150%, and those of a letter typed as the keyboard rises. */
async function checkOtherLists(
  browser,
  screen,
) {
  for (const form of LIST_FORMS) {
    for (const text of [16, 24]) {
      const inSightHere = screen.name === SHORTEST.name && text === SHORTEST.text ? form.shortest : IN_SIGHT
      const { context, page } = await openList(browser, screen)
      await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), text)
      await checkOtherList(
        page,
        { ...screen, inSightHere },
        form,
        `${screen.name} at ${(text / 16) * 100}% ${form.name}, suggestions`,
      )
      await context.close()
    }
  }
  if (screen.keyboardUp) await checkEarlyLetter(browser, screen)
}

async function checkOtherList(
  page,
  screen,
  form,
  where,
) {
  await form.open(page)
  const sheet = page.getByRole('dialog').last()
  const box = sheet.getByRole('combobox', { name: 'Description', exact: true }).filter({ visible: true }).first()
  await box.click()
  if (screen.keyboardUp) await keyboardUp(page, screen)
  await box.fill('s')
  await page.waitForTimeout(150)
  await checkListInSight(page, sheet, box, screen, where)
  const save = await form.save(sheet).boundingBox()
  const list = await listPlace(sheet)
  check(
    where,
    'the list does not cover the main button',
    save === null || list.bottom <= save.y || save.y >= list.foot,
    `list ends ${px(list.bottom)}, button at ${px(save?.y ?? 0)}`,
  )

  const question = page.getByRole('button', { name: 'Discard', exact: true })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  check(
    where,
    'Escape closes the list, and neither closes the sheet nor asks about it',
    (await listPlace(sheet)) === null && (await box.isVisible()) && (await question.count()) === 0,
  )
  // At the end, whatever is typed: the sheet's own trap puts the caret there or at the start.
  await box.press('End')
  await page.keyboard.type('h')
  await page.waitForTimeout(150)
  check(where, 'the list comes back when typing goes on', (await listPlace(sheet)) !== null)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  check(
    where,
    form.asks ? 'the next Escape asks about what was typed' : 'the next Escape closes the sheet',
    form.asks ? (await question.count()) === 1 : !(await box.isVisible()),
  )
}

/**
 * A first letter typed while the keyboard is still coming up, with motion on: the glide that puts the field at the top
 * (`useFieldReveal`) is still under way when the list opens, and has to leave the list its room.
 */
async function checkEarlyLetter(
  browser,
  screen,
) {
  const { context, page } = await openList(browser, screen, { motion: true })
  await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), SHORTEST.text)
  await addNew(page)
  const sheet = page.getByRole('dialog').last()
  await page.waitForTimeout(400)
  await description(sheet).click()
  await resizeTo(page, { width: screen.width, height: screen.keyboardUp })
  await page.waitForTimeout(100)
  await page.evaluate(() => document.documentElement.toggleAttribute('data-keyboard-open', true))
  await page.waitForTimeout(50)
  await page.keyboard.type('s')
  await page.waitForTimeout(700)
  await drawn(page)
  const list = await listPlace(sheet)
  const enough = screen.name === SHORTEST.name ? SHORTEST.inSight : IN_SIGHT
  check(
    `${screen.name} at 150% adding a payment, a letter typed as the keyboard rises`,
    `at least ${enough} suggestions are in sight`,
    list?.whole >= enough && list.bottom <= list.foot + 0.5,
    JSON.stringify(list),
  )
  await context.close()
}

const addNew = (page) => page.getByRole('button', { name: 'Add transaction', exact: true }).first().click()
/** Several at once, the form with a row for each. */
async function addSeveral(page) {
  await addNew(page)
  await page
    .getByRole('button', { name: 'Add multiple' })
    .or(page.getByRole('tab', { name: 'Add multiple' }))
    .click()
}
/** One row ticked and its description chosen to be changed. */
async function editSeveral(page) {
  await page.getByRole('button', { name: 'Transactions' }).first().click()
  await page.getByRole('button', { name: 'Select', exact: true }).first().click()
  await page.locator('label').filter({ hasText: 'Weekly shop' }).first().click()
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  const sheet = page.getByRole('dialog', { name: 'Edit selected' })
  await sheet.getByRole('checkbox', { name: 'Description', exact: true }).check()
}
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
    open: (page) => addSeveral(page),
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
    open: (page) => editSeveral(page),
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
        const lists = chosen({ name: 'editing a payment, suggestions' }) ? [...PHONES, ...LIST_SCREENS] : []
        for (const screen of lists) await checkEditLists(browser, screen)
        const others = chosen({ name: 'adding a payment, suggestions' }) ? [...PHONES, ...LIST_SCREENS] : []
        for (const screen of others) await checkOtherLists(browser, screen)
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
