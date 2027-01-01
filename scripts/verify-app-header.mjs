#!/usr/bin/env node
/**
 * Playwright check of the app's header and bottom tab bar on phones, in Chromium and WebKit, on the demo instance: the
 * app's name is shown whole beside the month, whatever the month, and every tab is on the screen with its name.
 *
 * For every width it writes each month of the year into the month control, for the latest month and for an earlier one
 * (which adds the "latest" button), with and without the mark of a saved month, under the app's name and under one of
 * six letters, so the layout does not lean on how short the name is. Each time the name and the month must be whole,
 * nothing may leave the header or lie over its neighbour, the mark may cover no letter and no arrow's sign, the arrows
 * must be at least 24px wide and far enough apart that a press a little off one does not land on the next, the month a
 * screen reader reads must lie over the one shown, and the header must be as tall as --exp-header says, which is what
 * sticks under it goes by. No control in the header may draw a box, the menu and refresh must offer a finger 44px on
 * the screen and each arrow 44px tall (one that runs to the screen's edge at least 30px wide; where the header
 * tightens, each arrow 44px wide too and refresh at least 24px), and no tap area may lie over another control's or
 * over the letters of the name.
 *
 * Text is made larger two ways, since the app meets both. In Chromium the browser's default text size is turned up
 * (WebKit has no switch for it), which moves the stylesheets' em steps as well as rem. In both engines the root font
 * size is set as well, which only moves rem: that is what the fit check does, and the header and the tab bar tighten
 * by their own width in rem so that they fit either way. That second way is measured under the app's own name only:
 * the header has a second row for a longer one only where the em steps give it one.
 *
 * At every width and text size the tab bar must keep all five tabs on the screen and at least 44px tall, each name
 * shown inside its tab and clear of the next, at its normal size wherever five fit at that size.
 *
 * From 768px the tabs are a rail at the side, of icons alone up to 1023px. There each tab must have the name for a screen
 * reader that it has in the bar, and the tab the person is on must be marked as it is there. On screens as short as a phone on
 * its side the rail must show all five tabs and the menu button whole and clear of the phone's safe areas, each with
 * 44px for a finger, a press on the menu button must open the menu, and one mark must be drawn.
 *
 * By hand, and in Chromium in `verify-goals-browser.yml`. Starts its own dev server on CAPTURE_PORT (5173 unless set),
 * with DOCS_CAPTURE=1 so it has the seeded demo data and nothing real. Nothing in it reads today's date.
 * Exits 1 and says what was measured if anything fails.
 *
 * ENGINES=chromium,webkit (default).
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

const WIDTHS = [320, 352, 353, 360, 375, 390, 402, 416, 417, 430, 480, 481, 767]
const TEXT_SIZES = [20, 24, 32]
/** Root font sizes for the second way of making text larger: 125% and 150%. */
const ROOT_SIZES = [20, 24]
const PHONES = [320, 375, 393, 430]
/** Where the tabs are a rail: a tablet, a phone on its side, and either side of where the rail gets its words. */
const RAILS = [
  [768, 1024],
  [844, 390],
  [1023, 700],
  [1024, 768],
]
/** Phones on their side, the shortest and one with too little width for the rail among them. */
const SHORT = [
  [667, 375],
  [768, 320],
  [844, 340],
  [844, 390],
  [932, 430],
  [1024, 390],
]
/** The safe areas of a phone on its side with its camera at the left, and of one that has none. */
const SAFE_AREAS = [
  { left: 0, bottom: 0 },
  { left: 59, bottom: 21 },
]
/** A finger's width: what each tap area must offer. */
const FINGER = 44
const SIX_LETTERS = 'Keddan'
/** How far from the middle of an arrow a finger may come down and still not be on the next one. */
const PRESS_REACH = 14

const failures = []

function startDev() {
  return spawn('npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], {
    cwd: ROOT,
    env: { ...process.env, DOCS_CAPTURE: '1' },
    stdio: 'ignore',
    detached: true,
  })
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

/** Runs in the page: writes each case into the header as it stands and returns what is wrong, and the least room left. */
async function measureHeader({ sixLetters, reach, finger }) {
  const { default: styles } = await import('/src/ui/components/MonthPicker.module.css')
  const { fullMonthLabel, shortMonthFullYearLabel } = await import('/src/engine/dates.ts')
  const header = document.querySelector('header')
  // The header is marked tight or not from a ResizeObserver, which reports before the next frame is drawn.
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  const name = header.querySelector('h1 > span')
  const label = header.querySelector(`.${styles.label}`)
  const picker = label.parentElement
  const ownName = name.textContent
  const wrong = []
  let spare = Infinity

  const textBox = (element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect()
  }
  const apart = (
    a,
    b,
  ) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5

  // The box a line of text has is taller than its letters, so what the mark must stay off is the letters as drawn.
  const pen = document.createElement('canvas').getContext('2d')
  const inkBoxes = (element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const lines = [...range.getClientRects()]
    const text = element.textContent.trim()
    const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(element)
    pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`
    return (lines.length > 1 ? text.split(' ') : [text]).map((words, i) => {
      const drawn = pen.measureText(words)
      const baseline = lines[i].top + drawn.fontBoundingBoxAscent
      return {
        left: lines[i].left,
        right: lines[i].right,
        top: baseline - drawn.actualBoundingBoxAscent,
        bottom: baseline + drawn.actualBoundingBoxDescent,
      }
    })
  }

  const look = (
    what,
    mark,
  ) => {
    const bar = header.getBoundingClientRect()
    const shown = [...label.children].find((part) => getComputedStyle(part).position !== 'absolute' && part.offsetWidth)
    const month = textBox(shown)
    const boxes = {
      name: textBox(name),
      month,
      ...Object.fromEntries(
        [...header.querySelectorAll('button')]
          .filter((button) => button.offsetWidth)
          .map((button) => [button.getAttribute('aria-label'), button.getBoundingClientRect()]),
      ),
    }
    const entries = Object.entries(boxes)
    const say = (problem) => wrong.push(`${what}: ${problem}`)
    entries.forEach(([id, box], i) => {
      if (box.left < bar.left + 8 || box.right > bar.right - 8) say(`${id} reaches ${box.left} to ${box.right}`)
      if (box.top < bar.top || box.bottom > bar.bottom) say(`${id} is taller than the header`)
      for (const [other, otherBox] of entries.slice(i + 1)) if (!apart(box, otherBox)) say(`${id} lies over ${other}`)
    })
    for (const element of [name, name.parentElement, shown, label]) {
      const { overflow } = getComputedStyle(element)
      if (overflow !== 'visible' && element.scrollWidth > element.clientWidth) say(`${element.textContent} is cut`)
    }
    const arrows = [...picker.querySelectorAll('button')].map((button) => button.getBoundingClientRect())
    const arrow = Math.min(...arrows.map((box) => box.width))
    if (arrow < 23.9) say(`an arrow is ${arrow}px wide`)
    arrows.slice(1).forEach((box, i) => {
      const before = arrows[i]
      const away = Math.min(box.left - (before.left + before.right) / 2, (box.left + box.right) / 2 - before.right)
      if (away < reach) say(`an arrow starts ${away}px from the middle of the next`)
    })
    const clear = (colour) => colour === 'transparent' || /^rgba\(.*,\s*0\)$/.test(colour)
    for (const element of [picker, ...header.querySelectorAll('button')]) {
      if (!element.offsetWidth) continue
      const style = getComputedStyle(element)
      const edged = ['Top', 'Right', 'Bottom', 'Left'].some(
        (side) => parseFloat(style[`border${side}Width`]) > 0 && !clear(style[`border${side}Color`]),
      )
      if (edged || !clear(style.backgroundColor))
        say(`${element.getAttribute('aria-label') ?? 'the month'} draws a box`)
    }
    /** The area a finger can press on the screen: the button, and its ::before where that reaches further. */
    const tapArea = (button) => {
      const box = button.getBoundingClientRect()
      const before = getComputedStyle(button, '::before')
      const at = (side) => (before.content === 'none' || before.position !== 'absolute' ? 0 : parseFloat(before[side]))
      return {
        left: Math.max(0, Math.min(box.left, box.left + at('left'))),
        right: Math.min(innerWidth, Math.max(box.right, box.right - at('right'))),
        top: Math.min(box.top, box.top + at('top')),
        bottom: Math.max(box.bottom, box.bottom - at('bottom')),
      }
    }
    const control = (label) => header.querySelector(`button[aria-label="${label}"]`)
    const refresh = control('Refresh data')
    // The narrow-header rules apply to one row only: under 19em the header has a second.
    const tight = header.dataset.headerRoom === 'tight' && matchMedia('(min-width: 19em)').matches
    const pressed = [control('Open navigation'), refresh, ...picker.querySelectorAll('button')].filter(Boolean)
    for (const button of pressed) {
      const area = tapArea(button)
      // Where the header tightens, refresh reaches only across the gaps either side of it, less than 44px; only there
      // do the arrows reach over the month. A tap area that runs to the screen's edge has all the room on that side.
      const arrow = picker.contains(button)
      let wide = finger
      if (tight && button === refresh) wide = 24
      else if (!tight && arrow) wide = 24
      else if (area.left < 0.5 || area.right > innerWidth - 0.5) wide = 30
      if (area.bottom - area.top < finger - 0.5 || area.right - area.left < wide - 0.5)
        say(`${button.getAttribute('aria-label')} offers ${area.right - area.left} by ${area.bottom - area.top}px`)
      for (const other of header.querySelectorAll('button'))
        if (
          other !== button &&
          other.offsetWidth &&
          !apart(area, pressed.includes(other) ? tapArea(other) : other.getBoundingClientRect())
        )
          say(`${button.getAttribute('aria-label')}'s tap area lies over ${other.getAttribute('aria-label')}'s`)
      if (!inkBoxes(name).every((ink) => apart(ink, area)))
        say(`${button.getAttribute('aria-label')}'s tap area lies over the name`)
    }
    if (mark) {
      const spot = mark.getBoundingClientRect()
      const signs = [...picker.querySelectorAll('button')].flatMap(inkBoxes)
      if (!inkBoxes(shown).every((ink) => apart(ink, spot))) say('the saved mark lies over the month')
      if (!signs.every((ink) => apart(ink, spot))) say('the saved mark lies over the sign of an arrow')
    }
    const read = label.querySelector(`.${styles.full}`).getBoundingClientRect()
    const room = label.getBoundingClientRect()
    if (read.width < room.width - 1 || read.height < room.height - 1 || apart(read, month))
      say(`the month a screen reader reads is ${read.width} by ${read.height}px, not over the one shown`)
    const probe = document.createElement('div')
    probe.style.cssText = 'position:absolute;height:var(--exp-header)'
    document.body.append(probe)
    const told = probe.offsetHeight
    probe.remove()
    if (Math.abs(header.offsetHeight - told) > 1) say(`the header is ${header.offsetHeight}px, --exp-header ${told}px`)
    const title = name.parentElement.getBoundingClientRect()
    spare = Math.min(spare, title.right - boxes.name.right)
  }

  const before = [...label.children].map((part) => part.textContent)
  for (const shownName of sixLetters ? [ownName, sixLetters] : [ownName]) {
    name.textContent = shownName
    for (const saved of [false, true]) {
      const mark = document.createElement('span')
      mark.className = styles.saved
      if (saved) label.after(mark)
      for (let month = 1; month <= 12; month += 1) {
        const value = `2024-${String(month).padStart(2, '0')}`
        const [full, short] = label.children
        full.textContent = fullMonthLabel(value)
        if (short) short.textContent = shortMonthFullYearLabel(value)
        look(`${shownName}, ${fullMonthLabel(value)}${saved ? ', saved mark' : ''}`, saved && mark)
      }
      mark.remove()
    }
  }
  name.textContent = ownName
  ;[...label.children].forEach((part, i) => (part.textContent = before[i]))
  return { wrong, spare: Math.round(spare * 10) / 10 }
}

/** Runs in the page: what is wrong with the bottom tab bar as it stands. */
function measureTabBar({ finger }) {
  const wrong = []
  const vw = document.documentElement.clientWidth
  const bar = [...document.querySelectorAll('nav[aria-label="Sections"]')].find(
    (nav) => getComputedStyle(nav).position === 'fixed',
  )
  const tabs = [...bar.querySelectorAll('button')]
  if (tabs.length !== 5) wrong.push(`${tabs.length} tabs`)
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize)
  // Five names at their normal size (0.75rem) take 24 times it with room between them, and the tabs 40px of padding.
  const roomForNormal = bar.clientWidth >= 40 + root * 24 * 0.75
  const labels = tabs.map((tab) => {
    const label = tab.lastElementChild
    const box = tab.getBoundingClientRect()
    const text = label.getBoundingClientRect()
    const name = label.textContent
    if (box.left < -0.5 || box.right > vw + 0.5) wrong.push(`${name} reaches ${box.left} to ${box.right}`)
    if (box.height < finger - 0.5) wrong.push(`${name} is ${box.height}px tall`)
    if (text.width < 2 || label.scrollWidth > label.clientWidth + 0.5) wrong.push(`${name}'s name is not shown whole`)
    if (text.left < box.left - 0.5 || text.right > box.right + 0.5) wrong.push(`${name}'s name leaves its tab`)
    const size = parseFloat(getComputedStyle(label).fontSize)
    if (roomForNormal && Math.abs(size - root * 0.75) > 0.05)
      wrong.push(`${name} is ${size}px with room for its normal size`)
    return text
  })
  labels.slice(1).forEach((text, i) => {
    if (text.left < labels[i].right + 2)
      wrong.push(`${tabs[i + 1].lastElementChild.textContent} touches the name before it`)
  })
  return wrong
}

async function checkEngine(
  engine,
  widths,
  textSize,
  rootSize,
) {
  const args = textSize ? [`--blink-settings=defaultFontSize=${textSize}`] : []
  const browser = await launchOnDay(LAUNCH[engine], { args })
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true })
    const page = await context.newPage()
    page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
    await page.goto(`${BASE}/`)
    await page.waitForSelector('text=Recent activity', { timeout: 30000 })
    await openingGone(page)
    await page.evaluate(() => document.fonts.ready)
    // In a fallback font every width below is another one, and the machine's fonts would decide the answer.
    const ownFont = await page.evaluate(() =>
      [...document.fonts].some((f) => /Manrope/.test(f.family) && f.status === 'loaded'),
    )
    if (!ownFont) failures.push(`${engine}: the app's own font did not load`)
    // The name slides in when the app opens, and a name on its way is not where it will be.
    await page.waitForFunction(() => !document.querySelector('header').getAnimations({ subtree: true }).length)
    if (rootSize) await page.evaluate((px) => (document.documentElement.style.fontSize = `${px}px`), rootSize)
    if (textSize || rootSize) {
      const root = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
      if (root !== (textSize ?? rootSize))
        failures.push(`${engine}: text size ${textSize ?? rootSize} was not applied (${root})`)
    }
    for (const past of [false, true]) {
      if (past) await page.click('button[aria-label="Previous month"]')
      for (const width of widths) {
        await page.setViewportSize({ width, height: 812 })
        const { wrong, spare } = await page.evaluate(measureHeader, {
          sixLetters: rootSize ? null : SIX_LETTERS,
          reach: PRESS_REACH,
          finger: FINGER,
        })
        wrong.push(...(await page.evaluate(measureTabBar, { finger: FINGER })).map((problem) => `tab bar: ${problem}`))
        const text = textSize ? `, ${textSize}px text` : rootSize ? `, ${rootSize}px root font` : ''
        const where = `${engine} ${width}px${text}, ${past ? 'earlier' : 'latest'} month`
        console.log(`  ${wrong.length ? 'FAIL' : 'ok  '} ${where}: at least ${spare}px beside the name`)
        for (const problem of wrong.slice(0, 4)) console.log(`         ${problem}`)
        failures.push(...wrong.map((problem) => `${where}: ${problem}`))
      }
    }
  } finally {
    await browser.close()
  }
}

/** What a screen reader has for each tab shown: its name, and whether it is the one the person is on. */
async function tabsRead(page) {
  const tabs = await page.locator('nav').getByRole('button').filter({ visible: true }).all()
  return Promise.all(
    tabs.map(async (tab) => {
      const [read] = (await tab.ariaSnapshot()).split('\n')
      return `${read.replace(/^- |:$/g, '')}${(await tab.getAttribute('aria-current')) === 'page' ? ', current' : ''}`
    }),
  )
}

async function checkRail(engine) {
  const browser = await launchOnDay(LAUNCH[engine])
  try {
    const page = await browser.newPage({ viewport: { width: 767, height: 1024 } })
    await page.goto(`${BASE}/`)
    await page.waitForSelector('text=Recent activity', { timeout: 30000 })
    await openingGone(page)
    for (const title of ['Dashboard', 'Settings']) {
      await page.setViewportSize({ width: 767, height: 1024 })
      const tab = page.locator('nav button').filter({ hasText: title, visible: true })
      await tab.click()
      await tab.and(page.locator('[aria-current="page"]')).waitFor()
      const bar = await tabsRead(page)
      if (bar.length !== 5 || bar.filter((tab) => tab.endsWith(', current')).length !== 1)
        failures.push(`${engine}: the bar reads ${bar.join(' | ')}`)
      for (const [width, height] of RAILS) {
        await page.setViewportSize({ width, height })
        const rail = await tabsRead(page)
        const same = rail.join(' | ') === bar.join(' | ')
        const where = `${engine} ${width}x${height}, on ${title}`
        console.log(`  ${same ? 'ok  ' : 'FAIL'} ${where}: the rail reads ${rail.join(' | ')}`)
        if (!same) failures.push(`${where}: the rail reads ${rail.join(' | ')}, the bar ${bar.join(' | ')}`)
      }
    }
  } finally {
    await browser.close()
  }
}

/** Runs in the page: what is wrong with the rail, or with the menu button in the header where there is no rail. */
function measureShort({ finger, safe }) {
  const wrong = []
  const shown = (selector) => [...document.querySelectorAll(selector)].filter((element) => element.offsetWidth)
  const rail = shown('aside')[0]
  const marks = shown('button[aria-label="Replay the logo animation"]')
  if (marks.length !== 1) wrong.push(`${marks.length} marks are drawn`)
  if (!rail) return wrong
  const controls = shown('aside button')
  const parts = controls.filter((button) => !marks.includes(button))
  if (parts.length !== 6) wrong.push(`${parts.length} controls in the rail`)
  if (rail.scrollHeight > rail.clientHeight) wrong.push(`the rail holds ${rail.scrollHeight} of ${rail.clientHeight}px`)
  let above = 0
  for (const button of controls) {
    const box = button.getBoundingClientRect()
    const what = button.textContent || 'the mark'
    if (box.left < safe.left || box.top < 0 || box.bottom > innerHeight - safe.bottom + 0.5)
      wrong.push(`${what} is at ${box.left}, ${box.top} to ${box.bottom} of ${innerHeight}`)
    const before = getComputedStyle(button, '::before')
    const drawn = before.content !== 'none' && before.position === 'absolute'
    const tall = drawn ? Math.max(box.height, parseFloat(before.height)) : box.height
    if (tall < finger - 0.5 || Math.max(box.width, drawn ? parseFloat(before.width) : 0) < finger - 0.5)
      wrong.push(`${what} offers ${box.width} by ${tall}px`)
    const top = (box.top + box.bottom - tall) / 2
    if (top < above - 0.5) wrong.push(`${what}'s tap area lies over the one above it`)
    above = (box.top + box.bottom + tall) / 2
  }
  return wrong
}

/** Chromium can be told what its safe areas are. WebKit cannot, so there they are written into the style sheets. */
async function giveSafeAreas(
  engine,
  page,
  insets,
) {
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
    return
  }
  await page.route(/\.css/, async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/env\(safe-area-inset-(\w+)[^)]*\)/g, (_, side) => `${insets[side]}px`)
    await route.fulfill({ response, body })
  })
}

async function checkShort(engine) {
  const browser = await launchOnDay(LAUNCH[engine])
  try {
    for (const safe of SAFE_AREAS) {
      const page = await browser.newPage({ viewport: { width: 844, height: 390 } })
      await giveSafeAreas(engine, page, { ...safe, top: 0, right: safe.left })
      await page.goto(`${BASE}/`)
      await page.waitForSelector('text=Recent activity', { timeout: 30000 })
      await openingGone(page)
      for (const [width, height] of SHORT) {
        await page.setViewportSize({ width, height })
        const wrong = await page.evaluate(measureShort, { finger: FINGER, safe })
        const menu = page.getByRole('button', { name: /^(Navigate|Open navigation)$/ })
        const box = (await menu.count()) === 1 ? await menu.boundingBox() : null
        if (!box) wrong.push('there is no menu button with a name')
        else {
          // Where the button is, without scrolling to it first as click() would.
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
          const opened = page.getByRole('dialog')
          await opened.waitFor({ timeout: 3000 }).catch(() => wrong.push('a press on the menu button opens nothing'))
          await page.keyboard.press('Escape')
          await opened.waitFor({ state: 'detached' })
        }
        const where = `${engine} ${width}x${height}${safe.left ? ', safe areas' : ''}`
        console.log(`  ${wrong.length ? 'FAIL' : 'ok  '} ${where}: the tabs and the menu`)
        for (const problem of wrong) console.log(`         ${problem}`)
        failures.push(...wrong.map((problem) => `${where}: ${problem}`))
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
}

if (await answers()) {
  console.error(`Something already answers on ${BASE}. Set CAPTURE_PORT to a free port.`)
  process.exit(1)
}
const dev = startDev()
try {
  await waitForServer()
  for (const engine of ENGINES) await checkRail(engine)
  for (const engine of ENGINES) await checkShort(engine)
  for (const engine of ENGINES) await checkEngine(engine, WIDTHS)
  if (ENGINES.includes('chromium')) {
    for (const size of TEXT_SIZES) await checkEngine('chromium', [320, 375, 390, 430], size)
  }
  for (const engine of ENGINES) for (const size of ROOT_SIZES) await checkEngine(engine, PHONES, undefined, size)
} finally {
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    /* already exited */
  }
}
console.log(failures.length ? `\n${failures.length} failed` : '\nAll good')
process.exit(failures.length ? 1 : 0)
