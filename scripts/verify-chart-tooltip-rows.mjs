#!/usr/bin/env node
/**
 * Playwright check of the Goals plan chart's card, in Chromium and WebKit. On a phone a press shows a card above the
 * chart, one line a scenario, saying what the sheet that the row under the chart opens says. In a tablet's split view,
 * which has the lines listed under the chart instead of that row, it says what the list says, and there is no card while
 * that list can be read whole.
 *
 * Safari once drew every wrapped name of this card half over the row above, and a card with six long names took half
 * the screen or, where it did not fit above the chart, was hidden. So the demo plan is given six scenarios with long
 * names, two of them starting alike, one a single word, starting on different days so some lines have ended by the
 * last year, and the chart is pressed at its first year and its last, with the page at its top, the chart low on the
 * screen and high, at 320, 375, 393 and 430px, at the usual text size and larger; and at 640px, the split view, with two
 * and four plans too, with the list placed whole on screen. Each press there reads from the page whether the list (its
 * year and every row) is inside the
 * screen below what is pinned at the top and above the tab bar: clear of those edges by 8px there must be no card, cut
 * there must be one unless its only place was over the list (it is then laid out but held back), and between the two
 * the app may hold what it decided a moment before. A card is never drawn over a line of the list that can be read, nor
 * over any of the phone's row, which it goes under where there is no room above the chart; only with no room there either
 * is it held back, and the row names the year. Where there is a card it must:
 *
 * - lie on screen above the tab bar, over the app's header only where it needs that room and then drawn on top of it,
 *   and off the chart, so the point pressed stays in sight;
 * - keep each name to one line, apart from its figure, and the figure whole and on one line too (words in its place,
 *   such as "starts Jul 2027", take half the row at most and wrap beyond it). Where the lines ended in different years
 *   each ended row says its own, and that alone may go under the figure, where beside it the name would have less room
 *   than five letters;
 * - cut a name that does not fit, never draw it over the figure, keep its first word whole and, in two names that start
 *   alike, the letters up to where they differ;
 * - scroll its own rows where they do not all fit;
 * - give the rows the list, or on a phone the sheet, gives, in its order and with its figures, headed with its year;
 * - at the last year, ring an ended line's figure and say when it ended.
 *
 * The list's own rows must lie apart too, a screen reader must be told the year, and in Chromium the page is dragged up
 * to the row or the list after a press of the last year and the year must stay, and a finger slid across the chart and back while
 * the page wobbles 3px over the list's edge may bring the card once, not make it come and go. Where lines go under zero
 * and the plot runs below it, a press at the first year, the dip and the last year keeps the same rules: a card that
 * gives the list's rows where the list is cut, none where it is whole. An upright tablet's card follows the finger with
 * the same rows; on a computer a hover shows no card, as before.
 *
 * Larger text is the page's root size turned up, which is what the app's sizes are counted in; WebKit has no switch
 * for the browser's own text size.
 *
 * By hand, and in `verify-goals-browser.yml`. Starts its own dev server on CAPTURE_PORT (5173 unless set), with
 * DOCS_CAPTURE=1 so it has the demo data and nothing real. ENGINES picks the browsers (both unless set). Exits 1 and
 * says what was measured if anything fails.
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
/** Long enough for the screen reader's line, which waits for the year to settle. */
const SETTLE_MS = 800

const WIDTHS = [320, 375, 393, 430]
/** A tablet's split view: wider than a phone, so it has the list, and narrow enough that the card docks to the chart. */
const LIST_WIDTH = 640
/**
 * Where a finger reads the first and last year of a chart that runs to the screen's borders: just inside the strip at
 * either side that a phone keeps for its own gestures (`src/ui/charts/chartGesture.ts`).
 */
const FIRST = (box) => box.x + 21
const LAST = (box) => box.x + box.width - 21
const TEXT_SIZES = [16, 20, 24]
const NAMES = [
  'Keep renting and invest everything until sixty',
  'Buy a flat in year 10 and keep investing (a quarter down, 25-year loan)',
  'Take_a_sabbatical_year_then_invest_twice_as_much',
  'Buy a flat in year 10 and keep investing (a third down, 30-year loan)',
  'Start a business in year 3 and invest what it earns after year 8',
  'Buy a house with a friend in year 10 and split every cost (20% down)',
]

/** Names short enough for one line, so a row gains a line where its figure says when its line ended. */
const SHORT_NAMES = ['Rent', 'Buy a flat', 'Sabbatical', 'Flat, 30% down', 'Business', 'With a friend']

const failures = []

/**
 * The demo plan with `count` long-named scenarios; one starts earlier and runs longer, so the rest have ended by its
 * end.
 */
function scenarios(
  count,
  names = NAMES,
) {
  const early = Math.min(4, count - 1)
  return names.slice(0, count).map((name, i) => ({
    name,
    sortOrder: i,
    startInvestedCents: 30_000_000,
    monthlyContributionCents: 100_000 + i * 20_000,
    expectedRealReturn: 0.07,
    horizonYears: i === early ? 32 : 30,
    planStartDate: i === early ? '2025-03-01' : '2026-07-01',
    housePriceCents: 42_000_000,
    downPaymentFraction: 0.25,
    housePurchaseYear: i % 2 === 1 ? 10 : null,
    transactionCostsCents: 50_000,
    mortgageTermYears: 30,
    mortgageRateAnnual: 0.03,
    houseAppreciationRate: 0.025,
    rentMonthlyCents: 120_000,
    annualSpendCents: 4_000_000,
    safeWithdrawalRate: 0.04,
  }))
}

/** The same plans with one that ends two years before the rest, so no one year is every ended line's. */
function endingApart() {
  return scenarios(NAMES.length).map((plan, i) => (i === 1 ? { ...plan, horizonYears: 28 } : plan))
}

/**
 * The demo's first plan beside two that a big cost in their second year takes under zero, a little (about 20k €) and
 * a long way, so the plot runs below zero as the axis draws it there.
 */
function dippingScenarios() {
  const [plan] = scenarios(1)
  return [
    { ...plan, name: 'Plan', sortOrder: 0, housePurchaseYear: null },
    { ...plan, name: 'Small dip', sortOrder: 1, housePurchaseYear: null, lifeEvents: [cost(39_000_000)] },
    { ...plan, name: 'Deep dip', sortOrder: 2, housePurchaseYear: null, lifeEvents: [cost(200_000_000)] },
  ]
}

function cost(cents) {
  return { year: 2, amountCents: -cents, label: 'Big cost' }
}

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

/**
 * Runs in the page: what is wrong with the card a press shows, and with the list, or a phone's row, under the chart. A
 * part of a row is
 * measured by its text, not its box, since text that cannot break runs out of a box that keeps its size. `docked` is
 * false for the tablet's card, which floats by the finger instead of sitting on the chart's edge.
 */
function measurePress(docked) {
  const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  const chartCard = svg.closest('[class*="chartCard"]')
  const wrong = []
  const squeezed = []
  const box = (el) => el.getBoundingClientRect()
  const text = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect()
  }
  const shown = [...document.querySelectorAll('[role="tooltip"]')].filter(
    (t) => box(t).height > 0 && getComputedStyle(t).visibility === 'visible',
  )
  const heading = chartCard.querySelector('[class*="yearHeader"]')
  // A phone has one row that names the year in place of the list, and the card may not cover it but never gives way to
  // it. What it says is its first layer; the others only keep its size.
  const phoneRow = chartCard.querySelector('button[data-keeps-reading]')
  const year =
    heading?.textContent ?? phoneRow?.querySelector(':scope > span:not([aria-hidden]) strong')?.textContent ?? null
  // Whether the list under the chart can be read whole: its heading and rows inside the screen below whatever is
  // pinned at the top (the header, the Goals tabs once stuck) and above the tab bar. Clear by 8px is whole, cut is cut,
  // and between the two the app may still hold what it decided a moment ago.
  const headerBottom = box(document.querySelector('header')).bottom
  const pinnedTop = Math.max(
    headerBottom,
    ...[...document.querySelectorAll('nav, [class*="nav"]')]
      .filter((el) => ['sticky', 'fixed'].includes(getComputedStyle(el).position))
      .filter((el) => box(el).top <= headerBottom + 1 && box(el).bottom > headerBottom && box(el).height < 200)
      .map((el) => box(el).bottom),
  )
  const bar = document.querySelector('[class*="bottomBar"]')
  const barTop = bar && box(bar).height > 0 ? box(bar).top : innerHeight
  const readRows = heading ? [heading, ...heading.parentElement.querySelectorAll(':scope > ul > li')] : []
  const readings = phoneRow ? [phoneRow] : readRows.slice(1)
  const inside = (m) =>
    readRows.length > 1 && readRows.every((r) => box(r).top >= pinnedTop + m && box(r).bottom <= barTop - m)
  const listState = phoneRow ? 'a row' : inside(8) ? 'whole' : inside(-0.5) ? 'at the edge' : 'cut'
  const result = {
    wrong,
    squeezed,
    year,
    list: listState,
    lines: Math.max(0, readRows.length - 1),
    rows: 0,
    cut: 0,
    scrolls: false,
    side: '-',
    overHeader: false,
    ended: 0,
    under: 0,
    wrapped: 0,
  }
  if (!year) wrong.push('the list names no year')
  if (!svg.querySelector('line[class*="crosshair"]')) wrong.push('the chart marks no year')
  const told = chartCard.querySelector('[role="status"]')?.textContent ?? ''
  if (docked && year && !told.startsWith(`${year}.`))
    wrong.push(`a screen reader is told "${told.slice(0, 40)}", not the year ${year}`)
  // A cut list with no card is right only where the card's one place was over the list: it is then laid out there,
  // held back, and the rows in sight are the reading.
  const heldBack = document.querySelector('[class*="tooltipHeldBack"]')
  result.heldBack = heldBack !== null
  if (shown.length === 0) {
    // A card belongs to a chart mostly on screen (40% of it inside the band): with less, there is none, as before.
    const plotBox = box(svg)
    const chartShown = Math.max(0, Math.min(plotBox.bottom, barTop) - Math.max(plotBox.top, pinnedTop)) / plotBox.height
    if (['cut', 'a row'].includes(listState) && !heldBack && chartShown >= 0.45)
      wrong.push('no card is shown, and the year is not read in full under the chart either')
    // Held back only with a line of the list to read: a line row whose first line of words is inside the screen, or
    // within the 8px the app keeps a list counted in sight while it moves. The heading alone is not a reading.
    const firstLine = (row) => {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node && !node.textContent.trim()) node = walker.nextNode()
      if (!node) return null
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getClientRects()[0] ?? null
    }
    const readable = readings.some((r) => {
      const line = firstLine(r)
      return line && line.top < barTop + 8 && line.bottom > pinnedTop - 8
    })
    // Or held back because the room on its side is under half the least card (6.5rem), too small for a row.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const squeezed = heldBack && parseFloat(heldBack.style.maxHeight) < 3.25 * rem
    if (heldBack && !phoneRow && !readable && !squeezed)
      wrong.push('the card is held back with no line of the list to read')
    if (heldBack && phoneRow && !squeezed) wrong.push('the card is held back with room for it')
    // Out of the way while held back: not read out, and a tap where it would be reaches the page under it.
    if (heldBack) {
      const at = box(heldBack)
      if (heldBack.getAttribute('aria-hidden') !== 'true') wrong.push('the held-back card is still read out')
      const hit = document.elementFromPoint(at.left + at.width / 2, Math.min(at.top + at.height / 2, innerHeight - 1))
      if (hit && heldBack.contains(hit)) wrong.push('a tap where the held-back card would be lands on it')
    }
    return result
  }
  if (listState === 'whole') wrong.push('the list is whole on screen, and a card covers the page all the same')
  if (shown.length !== 1) {
    wrong.push(`${shown.length} cards are shown`)
    return result
  }
  const [tip] = shown
  const at = box(tip)
  // Never drawn over a line of the list that can be read: a line row whose first line of words is inside the screen.
  // The heading alone, or a sliver of a row, is not a reading, and a card may sit there.
  const covered = readings.filter((r) => {
    // None of a phone's row, whatever part of it is in sight: it is the way to every figure.
    if (phoneRow) return box(r).top < at.bottom - 0.5 && box(r).bottom > at.top + 0.5
    const walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && !node.textContent.trim()) node = walker.nextNode()
    if (!node) return false
    const range = document.createRange()
    range.selectNodeContents(node)
    const line = range.getClientRects()[0]
    const b = box(r)
    const readable = line && line.top >= pinnedTop - 0.5 && line.bottom <= barTop + 0.5
    return readable && b.top < at.bottom - 0.5 && b.bottom > at.top + 0.5
  }).length
  if (covered) wrong.push(`the card covers ${covered} rows in sight under the chart`)

  // On screen, over the header if it needs that room but drawn on top of it, above the tab bar, and off the chart. A
  // browser has no status bar, so the screen's top is the limit.
  const header = box(document.querySelector('header')).bottom
  const tabBar = document.querySelector('[class*="bottomBar"]')
  const bottom = tabBar && box(tabBar).height > 0 ? box(tabBar).top : innerHeight
  if (at.left < -0.5 || at.right > innerWidth + 0.5) wrong.push(`the card runs from x ${at.left} to ${at.right}`)
  // A pixel's slack at the bottom: the tab bar's top border is not in the height the card is capped by.
  if (at.top < -0.5 || at.bottom > bottom + 1.5)
    wrong.push(`the card runs from y ${at.top} to ${at.bottom}, off the screen or under the tab bar (${bottom})`)
  result.overHeader = docked && at.top < header - 0.5
  // The card lets taps through, so what is drawn on top is asked with that switched off for a moment.
  const taps = tip.style.pointerEvents
  tip.style.pointerEvents = 'auto'
  const onTop = tip.contains(document.elementFromPoint(at.left + at.width / 2, Math.max(at.top + 2, 1)))
  tip.style.pointerEvents = taps
  if (result.overHeader && !onTop)
    wrong.push(`the card reaches ${header - at.top}px into the header but is drawn under it`)
  const plot = box(svg)
  if (docked && at.bottom > plot.top + 0.5 && at.top < plot.bottom - 0.5)
    wrong.push(`the card (${at.top} to ${at.bottom}) lies over the chart (${plot.top} to ${plot.bottom})`)
  result.side = at.bottom <= plot.top + 0.5 ? 'above' : at.top >= plot.bottom - 0.5 ? 'below' : 'over'

  // Its rows reachable: what does not fit scrolls.
  result.scrolls = tip.scrollHeight > tip.clientHeight + 1
  if (result.scrolls && getComputedStyle(tip).overflowY !== 'auto')
    wrong.push(`${tip.scrollHeight - tip.clientHeight}px of rows are cut off and cannot be scrolled to`)

  // The year pressed heads both.
  const title = tip.querySelector('p')?.textContent ?? ''
  if (!year || !title.startsWith(year)) wrong.push(`the card is headed "${title}", the list "${year}"`)
  const sharedEnd = /ended (\d{4})$/.exec(title)?.[1]

  // One line a row, the name apart from its figure, the figure whole, and the word where two names part in sight.
  const cardRows = [...tip.querySelectorAll('li')].map((li) => {
    const name = li.querySelector('[class*="tooltipName"]')
    const value = li.querySelector('[class*="tooltipValue"]')
    const tail = li.querySelector('[class*="tooltipNameTail"]')
    const lineHeight = parseFloat(getComputedStyle(li).lineHeight)
    const label = li.querySelector('[class*="tooltipLabel"]').textContent.trim()
    const ended = value.querySelector('[class*="tooltipEndedRing"]') !== null
    // The note beside the figure, not the ring before it, whose name starts the same.
    const note = value.querySelector('[class*="_tooltipEnded_"]')
    const own = note !== null
    const figure = value.textContent.trim()
    if (!name) wrong.push(`"${label.slice(0, 24)}" is not drawn on one line`)
    else {
      // Words in place of a figure may wrap under themselves; a name and a figure never do.
      const status = value.matches('[class*="tooltipStatus"]')
      const amount = document.createRange()
      amount.selectNodeContents(value)
      if (note) amount.setEndBefore(note)
      const beside = amount.getBoundingClientRect()
      const noteUnder = own && box(note).top > beside.top + lineHeight * 0.5
      if (noteUnder) {
        result.under += 1
        // What the name would have with the year back beside the figure.
        const onOneLine = box(name).width + box(value).width - beside.width - box(note).width
        if (onOneLine > parseFloat(getComputedStyle(li).fontSize) * 5)
          wrong.push(`"${label.slice(0, 24)}": its year is under its figure with ${onOneLine}px for the name beside it`)
      }
      const lines = noteUnder ? 2 : 1
      if (!status && beside.height > lineHeight * 1.5)
        wrong.push(`"${label.slice(0, 24)}": its figure takes ${beside.height}px, more than one line (${lineHeight}px)`)
      if (box(name).height > lineHeight * 1.5 || (!status && box(li).height > lineHeight * (lines + 0.5)))
        wrong.push(`"${label.slice(0, 24)}" takes ${box(li).height}px, more than ${lines} of ${lineHeight}px`)
      if (status && box(value).width > box(li).width * 0.5 + 0.5)
        wrong.push(`"${label.slice(0, 24)}": "${figure}" takes ${box(value).width}px, over half its row`)
      if (box(name).right > text(value).left + 0.5)
        wrong.push(`"${label.slice(0, 24)}" runs ${box(name).right - text(value).left}px over its figure`)
      if (value.scrollWidth > value.clientWidth + 0.5 || text(value).right > box(li).right + 0.5)
        wrong.push(`"${label.slice(0, 24)}": its figure "${figure}" is cut`)
      const parts = [name, ...name.children]
      if (parts.some((p) => p.scrollWidth > p.clientWidth + 0.5)) result.cut += 1
      // A part with more name than room must hide the rest behind an ellipsis, not draw it over the figure.
      if (parts.some((p) => p.scrollWidth > p.clientWidth + 0.5 && getComputedStyle(p).overflowX === 'visible'))
        wrong.push(`"${label.slice(0, 24)}" draws what does not fit over its figure`)
      // The name's start never vanishes, and its first word stays whole, with an ellipsis after it where more was cut,
      // unless that alone is wider than the name's room.
      const start = name.firstElementChild
      const em = parseFloat(getComputedStyle(start).fontSize)
      const range = (
        el,
        end,
      ) => {
        const r = document.createRange()
        r.setStart(el.firstChild, 0)
        r.setEnd(el.firstChild, end)
        return r.getBoundingClientRect().width
      }
      const dots = document.createElement('span')
      dots.textContent = '\u2026'
      start.append(dots)
      const ellipsis = dots.getBoundingClientRect().width
      dots.remove()
      const firstWord = start.textContent.match(/^\S+/)?.[0].length ?? 0
      const startCut = start.scrollWidth > start.clientWidth + 0.5
      const needs = range(start, firstWord) + (startCut ? ellipsis : 0)
      // Where the name has less than five letters' room, as at 320px with larger text beside "starts Jul 2026", it cannot
      // keep both its first word and where it differs: that is reported, not judged.
      const squeezedName = box(name).width < em * 5
      if (start.clientWidth < em * 0.5 && box(name).width >= em * 3)
        wrong.push(`"${label.slice(0, 24)}": the start of its name has vanished`)
      else if (squeezedName && (startCut || tail))
        squeezed.push(`"${label.slice(0, 24)}": ${box(name).width.toFixed(0)}px for its name`)
      else if (start.clientWidth + 0.5 < Math.min(needs, box(name).width))
        wrong.push(`"${label.slice(0, 24)}": its first word is cut to ${start.clientWidth}px of ${needs}px`)
      // Two names that start alike must keep their endings, or cut at the end they read the same.
      const labels = [...tip.querySelectorAll('[class*="tooltipLabel"]')].map((l) => l.textContent.trim())
      if (labels.filter((other) => other.slice(0, 12) === label.slice(0, 12)).length > 1 && !tail)
        wrong.push(`"${label.slice(0, 24)}" starts like another name but keeps no ending`)
      if (tail && !squeezedName) {
        // The word where it parts may lose its end, never the letter where it differs from a name cut at the same
        // place; from a name cut elsewhere its tail differs from its first letter.
        const headOf = (el) => {
          const parts = [...el.querySelector('[class*="tooltipName"]').children]
          const t = parts.findIndex((p) => p.matches('[class*="tooltipNameTail"]'))
          return t < 0 ? -1 : parts.slice(0, t).reduce((n, p) => n + p.textContent.length, 0)
        }
        const head = headOf(li)
        const differs = [...tip.querySelectorAll('li')]
          .filter((other) => other !== li && headOf(other) === head)
          .map((other) => {
            const text = other.querySelector('[class*="tooltipLabel"]').textContent.trim()
            return [...label].findIndex((c, k) => c !== text[k]) - head
          })
        const at = Math.max(0, ...differs)
        const tailCut = tail.scrollWidth > tail.clientWidth + 0.5
        const letters = range(tail, Math.min(at + 1, tail.textContent.length)) + (tailCut ? ellipsis : 0)
        if (tail.clientWidth + 0.5 < letters)
          wrong.push(`"${label.slice(0, 24)}": the letter where it differs from another name is cut`)
      }
    }
    if (ended) result.ended += 1
    return [label, ended && !own ? `${figure} (ended ${sharedEnd ?? 'not said'})` : figure]
  })
  result.rows = cardRows.length

  // The same rows as the list, which must lie apart itself.
  const list = heading?.parentElement.querySelector('ul')
  const listItems = [...(list?.querySelectorAll('li') ?? [])].filter((li) => !li.querySelector('[class*="rowHidden"]'))
  const listRows = listItems.map((li) => {
    const row = li.firstElementChild?.tagName === 'BUTTON' ? li.firstElementChild : li
    const [label, value] = [...row.children].slice(1)
    const nameEl = label.querySelector('[class*="label"]') ?? label
    return {
      said: [nameEl.textContent.trim(), value.textContent.trim()],
      row: box(row),
      parts: [label, value].map(text),
      column: box(label).width,
      fontSize: parseFloat(getComputedStyle(label).fontSize),
      lineHeight: parseFloat(getComputedStyle(label).lineHeight),
      name: li.textContent.slice(0, 24),
    }
  })
  const card = JSON.stringify(cardRows)
  const said = JSON.stringify(listRows.map((r) => r.said))
  result.said = cardRows
  if (!phoneRow && card !== said) wrong.push(`the card says ${card.slice(0, 160)}, the list ${said.slice(0, 160)}`)
  listRows.forEach(({ row, parts, column, fontSize, name }, i) => {
    for (const part of parts) {
      if (part.top < row.top - 0.5 || part.bottom > row.bottom + 0.5)
        wrong.push(
          `list "${name}" runs from ${part.top} to ${part.bottom}, out of its row (${row.top} to ${row.bottom})`,
        )
    }
    // A figure that never wraps can be wider than a narrow row at large text, and leave its name little room. How
    // such a row should be laid out is a design question, not this check's, so it is reported and not measured sideways.
    if (column < fontSize * 3) {
      squeezed.push(`list "${name}": its figure leaves the name ${column.toFixed(0)}px`)
      return
    }
    const [name_, value] = parts
    // Beside its name, or under it where the list is too narrow for both (large text on a narrow phone).
    if (name_.right > value.left + 0.5 && value.top < name_.bottom - 0.5)
      wrong.push(`list "${name}" runs ${name_.right - value.left}px over its figure`)
    const next = listRows[i + 1]
    if (next && row.bottom > next.row.top + 0.5)
      wrong.push(`list "${name}" reaches ${row.bottom - next.row.top}px into the next row`)
  })
  result.wrapped = listRows.filter(({ parts, lineHeight }) => parts[0].height > lineHeight * 1.5).length
  return result
}

/** Runs in the page, on a computer: what a hover shows that it did not before. */
function measureHover() {
  const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
  const wrong = []
  if ([...document.querySelectorAll('[role="tooltip"]')].some((t) => t.getBoundingClientRect().height > 0))
    wrong.push('a card is laid out')
  if (!svg.querySelector('line[class*="crosshair"]')) wrong.push('the hover reached no year')
  return wrong
}

async function openGoals(
  browser,
  viewport,
  textSize,
  count = NAMES.length,
  names = NAMES,
  plans = scenarios(count, names),
) {
  const context = await browser.newContext({ viewport, hasTouch: viewport.width < 900, locale: 'en-GB' })
  const page = await context.newPage()
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`))
  await page.route('**/fixtures/demo-goal-scenarios.json*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `export default ${JSON.stringify({ scenarios: plans })}`,
    }),
  )
  await page.goto(`${BASE}/`)
  await page.waitForSelector('text=Recent activity', { timeout: 30000 })
  await openingGone(page)
  await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), textSize)
  // The tab bar's button on a phone; on a tablet the menu's, whose name says more.
  for (const tab of await page.locator('button:has-text("Goals")').all()) {
    if (await tab.isVisible()) {
      await tab.click()
      break
    }
  }
  const chart = page.locator('main svg[aria-label^="Invested portfolio projection"]').first()
  await chart.waitFor({ timeout: 15000 })
  return { context, page, chart }
}

/**
 * Where the chart is put on the screen before a press: with the page at its top, as Goals opens; low, with room above
 * it; and high, just under the header.
 */
const PLACES = {
  top: () => window.scrollTo(0, 0),
  // The list's last row 16px above the tab bar, so the whole list is on screen where it fits.
  list: (svg) => {
    const rows = svg.closest('[class*="chartCard"]').querySelectorAll('ul[class*="_list_"] > li')
    const bar = document.querySelector('[class*="bottomBar"]').getBoundingClientRect().top
    if (rows.length) window.scrollBy(0, rows[rows.length - 1].getBoundingClientRect().bottom - (bar - 16))
  },
  low: (svg) => window.scrollBy(0, svg.getBoundingClientRect().bottom - (innerHeight - 130)),
  high: (svg) =>
    window.scrollBy(
      0,
      svg.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom - 8,
    ),
}

/**
 * How far down the screen to press the chart: its middle, or lower where the Goals tabs pinned over it cover that; null
 * where no part of the plot is in sight above the tab bar.
 */
const pressHeight = (chart) =>
  chart.evaluate((svg) => {
    const { left, top, width, height } = svg.getBoundingClientRect()
    const onChart = (
      x,
      y,
    ) => svg.contains(document.elementFromPoint(x, y))
    return (
      [0.5, 0.6, 0.7, 0.8, 0.9]
        .map((share) => top + height * share)
        .find((y) => y < innerHeight - 80 && [21, 60, width / 2, width - 21].every((x) => onChart(left + x, y))) ?? null
    )
  })

/** Says what a press showed, and keeps what was wrong. */
function report(
  where,
  measured,
  end,
) {
  const { wrong, squeezed, year, list, lines, rows, cut, scrolls, side, overHeader, ended, wrapped, heldBack } =
    measured
  if (rows && rows < lines) wrong.push(`only ${rows} rows in the card, of ${lines} in the list`)
  if (rows && end === 'last' && !ended) wrong.push('no row says its line has ended')
  const card = rows
    ? `card of ${rows} rows ${side}${overHeader ? ' over the header' : ''}, ${cut} cut, ${ended} ended${scrolls ? ', scrolls' : ''}`
    : heldBack
      ? 'no card (held back)'
      : 'no card'
  console.log(
    `  ${wrong.length ? 'FAIL' : 'ok  '} ${where}: ${year}, ${lines} lines ${list}, ${card}; list ${wrapped} wrapped`,
  )
  for (const problem of wrong.slice(0, 4)) console.log(`         ${problem}`)
  if (squeezed.length) console.log(`         not measured sideways: ${squeezed.join('; ')}`)
  failures.push(...wrong.map((problem) => `${where}: ${problem}`))
}

/**
 * Starts sampling what each painted frame shows: whether a card is shown, and by how much the list under the chart is
 * cut (its heading and rows against what is pinned at the top and the tab bar's own box). Each sample is taken just
 * after paint, from a task queued in the frame, so it is what was drawn. `stopFrames` returns them.
 */
function startFrames() {
  const box = (el) => el.getBoundingClientRect()
  const frames = []
  window.__frames = frames
  window.__sampling = true
  const sample = () => {
    const card = [...document.querySelectorAll('[role="tooltip"]')].some(
      (t) => box(t).height > 0 && getComputedStyle(t).visibility === 'visible',
    )
    const svg = document.querySelector('main svg[aria-label^="Invested portfolio projection"]')
    const heading = svg?.closest('[class*="chartCard"]').querySelector('[class*="yearHeader"]')
    const phoneRow = svg?.closest('[class*="chartCard"]').querySelector('button[data-keeps-reading]')
    const list = heading ? [heading, ...heading.parentElement.querySelectorAll(':scope > ul > li')] : []
    const rows = phoneRow ? [phoneRow] : list
    const header = box(document.querySelector('header')).bottom
    const top = Math.max(
      header,
      ...[...document.querySelectorAll('[class*="nav"]')]
        .filter((el) => getComputedStyle(el).position === 'sticky' && box(el).top <= header + 1 && box(el).height < 200)
        .map((el) => box(el).bottom),
    )
    const bar = document.querySelector('[class*="bottomBar"]')
    const bottom = bar && box(bar).height > 0 ? box(bar).top : innerHeight
    const cut = rows.length ? Math.max(...rows.map((r) => Math.max(top - box(r).top, box(r).bottom - bottom))) : 0
    const heldBack = document.querySelector('[class*="tooltipHeldBack"]') !== null
    frames.push({ card, cut, rows: rows.length, heldBack })
  }
  const tick = () => {
    if (!window.__sampling) return
    setTimeout(sample, 0)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function stopFrames() {
  window.__sampling = false
  return window.__frames
}

/** Lets go of the year pressed, as a tap elsewhere does, so the next press decides afresh. */
const letGo = (svg) => svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

/**
 * Opens the phone's sheet for the year pressed and says where it and the card part: the lines, their order, and each
 * figure, which the sheet has in full and the card has shortened. The names are compared without the card's "(editing)".
 */
async function againstSheet(
  page,
  { said, year },
) {
  await page.locator('button[data-keeps-reading]').dispatchEvent('click')
  const sheet = page.getByRole('dialog')
  await sheet.waitFor()
  const { title, rows } = await sheet.evaluate((el) => ({
    title: el.querySelector('h2').textContent,
    rows: [...el.querySelectorAll('[data-year-list] > li')].map((li) => [
      li.querySelector('[class*="name"]').textContent.trim(),
      li.querySelector('[class*="amount"]').textContent.trim(),
    ]),
  }))
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  const wrong = []
  if (title !== year) wrong.push(`the sheet is headed "${title}", the row "${year}"`)
  const names = (list) => JSON.stringify(list.map(([name]) => name.replace(' (editing)', '')))
  if (names(said) !== names(rows)) wrong.push(`the card lists ${names(said).slice(0, 160)}, the sheet ${names(rows)}`)
  for (const [i, [name, short]] of said.entries()) {
    const full = rows[i]?.[1] ?? ''
    const [figure, ended] = [/^[^€]*€/.exec(full)?.[0], /ended (\d{4})/.exec(full)?.[1]]
    // The card has a dash for the plan from today before its check-in, where the sheet has room to say when it starts.
    const notYet = figure === undefined && (short === full || (short === '-' && full.startsWith('starts ')))
    if (figure === undefined ? !notYet : !sameFigure(short, figure))
      wrong.push(`"${name.slice(0, 24)}": the card says ${short}, the sheet ${full}`)
    if (/ended (\d{4})/.exec(short)?.[1] !== ended)
      wrong.push(`"${name.slice(0, 24)}": the card says ${short}, the sheet ${full}`)
  }
  return wrong
}

/** Whether "1,28M €" or "561k €" is "1.280.688 €" or "561.230 €" shortened: within half of its last digit. */
function sameFigure(
  short,
  full,
) {
  const [, digits, unit] = /(-?[\d.,]+)([kM]?)/.exec(short.replace('\u2212', '-')) ?? []
  if (digits === undefined) return false
  const scale = { k: 1e3, M: 1e6 }[unit] ?? 1
  const decimals = unit ? (digits.split(',')[1]?.length ?? 0) : 0
  const said = Number(digits.replaceAll('.', '').replace(',', '.')) * scale
  const exact = Number(full.replace('\u2212', '-').replace(/[^\d-]/g, ''))
  return Math.abs(said - exact) <= (scale / 10 ** decimals) * 0.5 + 1
}

/**
 * Presses the chart's first year and its last at each width and place, with `count` scenarios, and checks each press:
 * a card where the list is cut, none where it is whole, and the card's own rules where there is one.
 */
async function checkPhone(
  engine,
  browser,
  textSize,
  { count = NAMES.length, widths = WIDTHS, places = Object.keys(PLACES), plans, kind = '' } = {},
) {
  const { context, page, chart } = await openGoals(
    browser,
    { width: 375, height: 812 },
    textSize,
    count,
    NAMES,
    plans ?? scenarios(count),
  )
  const seen = { cut: 0, wrapped: 0, card: 0, none: 0, under: 0, beside: 0 }
  for (const width of widths) {
    const height = 812
    await page.setViewportSize({ width, height })
    for (const place of places) {
      await chart.evaluate(letGo)
      await chart.evaluate(PLACES[place])
      const box = await chart.boundingBox()
      // With large text the page's top can leave the chart below the screen, and the list's place can take it up under
      // the Goals tabs, with nothing there to press.
      const y = await pressHeight(chart)
      if (y === null) {
        console.log(`  --   ${engine} ${width}px, ${textSize}px text, ${count} plans, chart ${place}: off the screen`)
        continue
      }
      for (const [end, x] of [
        ['first', FIRST(box)],
        ['last', LAST(box)],
      ]) {
        await page.evaluate(startFrames)
        await page.touchscreen.tap(x, y)
        await page.waitForTimeout(SETTLE_MS)
        const frames = await page.evaluate(stopFrames)
        const measured = await page.evaluate(measurePress, true)
        // Decided before paint: a list whole on screen never shows the card, not even for a frame as the press begins.
        const flashed = frames.filter((f) => f.card && f.rows > 1 && f.cut < -8).length
        if (measured.list === 'whole' && flashed)
          measured.wrong.push(`the card was drawn over a whole list for ${flashed} frames as the press began`)
        seen.cut += measured.cut
        if (measured.rows && end === 'last') seen[measured.under ? 'under' : 'beside'] += 1
        seen.wrapped += measured.wrapped
        seen[measured.rows ? 'card' : 'none'] += 1
        const where = `${engine} ${width}px, ${textSize}px text, ${count} plans${kind}, chart ${place}, ${end} year`
        if (measured.rows && width !== LIST_WIDTH) {
          measured.wrong.push(...(await againstSheet(page, measured)))
          // The focus goes back to the row, which brings it on screen where it was not.
          await chart.evaluate(PLACES[place])
        }
        report(where, measured, end)
        if (engine === 'chromium' && end === 'last' && place === 'low') await checkDrag(page, where, measured.year)
      }
    }
  }
  // Long names at a phone's width must be cut somewhere, or the one-line rules measured nothing.
  const what = `${engine} ${textSize}px text, ${count} plans`
  const phone = !widths.includes(LIST_WIDTH)
  if (phone && !seen.cut) failures.push(`${what}: no name in any card was cut, so nothing was measured`)
  if (!phone && textSize === 24 && count === NAMES.length && !seen.wrapped)
    failures.push(`${what}: no name in the list wrapped, so the list measured nothing`)
  console.log(`       ${what}: ${seen.card} presses with a card, ${seen.none} with none`)
  await context.close()
  return seen
}

/**
 * Lines that ended in different years: each row then says its own beside its figure, or under it, and at the largest text
 * on the narrowest phone that once left the name nothing and ran the figure out of the card. Both places must be seen.
 */
async function checkEndingApart(
  engine,
  browser,
) {
  const seen = { under: 0, beside: 0 }
  for (const textSize of TEXT_SIZES) {
    const { under, beside } = await checkPhone(engine, browser, textSize, {
      places: ['low'],
      plans: endingApart(),
      kind: ' ending apart',
    })
    seen.under += under
    seen.beside += beside
  }
  if (!seen.under || !seen.beside)
    failures.push(
      `${engine} lines ending apart: the year was under a figure ${seen.under} times, beside ${seen.beside}`,
    )
}

/**
 * With lines under zero, the plot runs below zero (zero's label above its bottom edge), and a press at the first year,
 * at the dip and at the last year keeps every rule above beside a plot drawn that way: on a phone, and in the split view
 * with the list whole on screen, no card, and with it cut, a card giving the list's rows. Both must be seen.
 */
async function checkBelowZero(
  engine,
  browser,
) {
  const seen = { card: 0, none: 0 }
  for (const [width, textSize] of [
    [393, 16],
    [320, 24],
    [LIST_WIDTH, 16],
  ]) {
    const { context, page, chart } = await openGoals(
      browser,
      { width, height: 812 },
      textSize,
      3,
      NAMES,
      dippingScenarios(),
    )
    // Low as well as high: with the chart high its card is held back under the list, and low it shows above.
    for (const place of width === LIST_WIDTH ? ['list', 'high', 'low'] : ['high', 'low']) {
      await chart.evaluate(letGo)
      await chart.evaluate(PLACES[place])
      const box = await chart.boundingBox()
      const below = await chart.evaluate((svg) => {
        const clip = svg.querySelector('clipPath rect')
        const bottom = Number(clip.getAttribute('y')) + Number(clip.getAttribute('height'))
        const zero = [...svg.querySelectorAll('text')].find((t) => t.textContent.startsWith('0,00'))
        return zero ? bottom - Number(zero.getAttribute('y')) : 0
      })
      const where = `${engine} ${width}px, ${textSize}px text, lines under zero, chart ${place}`
      const y = await pressHeight(chart)
      if (y === null) {
        console.log(`  --   ${where}: off the screen`)
        continue
      }
      if (below < 1) failures.push(`${where}: the plot does not run below zero (${below}px), so nothing was measured`)
      // The plot runs over 30 years from border to border; within 60px of the left one the finger is a little ahead of
      // the year it reads (`readAt` in chartGesture.ts).
      const x = (year) => {
        const at = (box.width * year) / 30
        return box.x + (at < 60 ? 20.5 + (at * 2) / 3 : at)
      }
      for (const [end, at] of [
        ['first', x(0)],
        ['dip', x(2)],
        ['last', LAST(box)],
      ]) {
        await chart.evaluate(letGo)
        await page.touchscreen.tap(at, y)
        await page.waitForTimeout(SETTLE_MS)
        const measured = await page.evaluate(measurePress, true)
        const { wrong, year, rows, list } = measured
        // The three plans and the line being edited, as the list gives them (measurePress holds the card to the list).
        if (rows && rows < 3) wrong.push(`only ${rows} rows in the card`)
        if (rows || list === 'whole') seen[rows ? 'card' : 'none'] += 1
        console.log(
          `  ${wrong.length ? 'FAIL' : 'ok  '} ${where}, ${end} year: ${year}, list ${list}, ${rows ? `a card of ${rows} rows` : 'no card'}, ${Math.round(below)}px under zero`,
        )
        for (const problem of wrong.slice(0, 4)) console.log(`         ${problem}`)
        failures.push(...wrong.map((problem) => `${where}, ${end} year: ${problem}`))
      }
    }
    await context.close()
  }
  if (!seen.card) failures.push(`${engine} lines under zero: no press showed a card, so the card was not checked there`)
  if (!seen.none)
    failures.push(`${engine} lines under zero: no press had the list whole, so its giving way was not checked`)
}

/**
 * Slides a finger across the chart and back with the list at the bottom edge of the screen while the page wobbles a
 * few pixels either side of it: the card may come once, and must not come and go. Chromium only, through its own touch
 * input: WebKit has no way to drag a finger.
 */
async function checkSlide(
  browser,
  width,
  count,
  names = SHORT_NAMES,
  threshold = false,
) {
  const { context, page, chart } = await openGoals(browser, { width, height: 812 }, 16, count, names)
  const where = `chromium ${width}px, ${count} plans with ${names === SHORT_NAMES ? 'short' : 'long'} names${threshold ? ', the chart where the card stops fitting above it' : ''}`
  await chart.evaluate(PLACES.low)
  const box = await chart.boundingBox()
  const y = box.y + box.height * 0.5
  await page.touchscreen.tap(FIRST(box), y)
  await page.waitForTimeout(SETTLE_MS)
  if (threshold)
    // The chart's top just where a card stops fitting above it (the least a card is shrunk to, 6.5rem, and its gap),
    // with the list cut under the chart: the card's best place flips between above and nowhere as the page wobbles.
    await chart.evaluate((svg) => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
      window.scrollBy(0, svg.parentElement.getBoundingClientRect().top - (6.875 * rem + 1))
    })
  // Otherwise the list's last row 1px inside the tab bar's top, at the first year.
  else
    await chart.evaluate((svg) => {
      const rows = svg.closest('[class*="chartCard"]').querySelectorAll('ul[class*="_list_"] > li')
      const bar = document.querySelector('[class*="bottomBar"]').getBoundingClientRect().top
      window.scrollBy(0, rows[rows.length - 1].getBoundingClientRect().bottom - (bar - 1))
    })
  await page.waitForTimeout(200)
  const at = await chart.boundingBox()
  const cdp = await page.context().newCDPSession(page)
  const touch = (
    type,
    x,
  ) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: at.y + at.height * 0.5 }],
    })
  const xs = Array.from({ length: 21 }, (_, i) => FIRST(at) + ((LAST(at) - FIRST(at)) * i) / 20)
  const path = [...xs, ...xs.slice(0, -1).reverse()]
  const shown = []
  await page.evaluate(startFrames)
  await touch('touchStart', path[0])
  for (const [i, x] of path.entries()) {
    // The page wobbles 3px with the finger: the list's last row 2px over the tab bar, then 1px inside, and so on.
    await page.evaluate((dy) => window.scrollBy(0, dy), i % 2 ? -3 : 3)
    await touch('touchMove', x)
    await page.waitForTimeout(40)
    shown.push(
      await page.evaluate(() =>
        [...document.querySelectorAll('[role="tooltip"]')].some(
          (t) => t.getBoundingClientRect().height > 0 && getComputedStyle(t).visibility === 'visible',
        ),
      ),
    )
  }
  await touch('touchEnd')
  const frames = await page.evaluate(stopFrames)
  await context.close()
  // The card is there in the frame the list is cut in, never a frame or two after.
  // Held back is right: the card's only place was over the list, whose rows in sight are the reading.
  const bare = frames.filter((f) => !f.card && !f.heldBack && f.cut > 1)
  console.log(
    `  ${bare.length ? 'FAIL' : 'ok  '} ${where}: ${frames.length} frames drawn, ${bare.length} with the list cut and no card`,
  )
  if (bare.length)
    failures.push(
      `${where}: the list was cut by up to ${Math.max(...bare.map((f) => f.cut)).toFixed(0)}px with no card for ${bare.length} frames`,
    )
  const changes = shown.filter((v, i) => i > 0 && v !== shown[i - 1]).length
  console.log(
    `  ${changes <= 1 ? 'ok  ' : 'FAIL'} ${where}, a finger slid across and back with the list wobbling over the edge: the card changed ${changes} times`,
  )
  if (changes > 1)
    failures.push(`${where}: sliding a finger with the list at the edge made the card come and go ${changes} times`)
}

/**
 * Drags the page up from just below the chart, as one does to read the list, and checks the year stays. Chromium only,
 * through its own touch input: WebKit has no way to drag a finger.
 */
async function checkDrag(
  page,
  where,
  year,
) {
  const cdp = await page.context().newCDPSession(page)
  const chart = await page.locator('main svg[aria-label^="Invested portfolio projection"]').first().boundingBox()
  const from = chart.y + chart.height + 10
  const touch = (
    type,
    y,
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 100, y }] })
  await touch('touchStart', from)
  for (let y = from - 20; y >= from - 300; y -= 20) {
    await touch('touchMove', y)
    await page.waitForTimeout(16)
  }
  await touch('touchEnd')
  await page.waitForTimeout(SETTLE_MS)
  const heading = await page.evaluate(
    () =>
      document
        .querySelector('main svg[aria-label^="Invested portfolio projection"]')
        .closest('[class*="chartCard"]')
        .querySelector('[class*="yearHeader"], button[data-keeps-reading] strong')?.textContent,
  )
  const kept = heading === year
  console.log(`  ${kept ? 'ok  ' : 'FAIL'} ${where}, page dragged up: still ${heading}`)
  if (!kept) failures.push(`${where}: dragging the page up left the year ${heading}, not ${year}`)
}

/** An upright tablet: narrow enough for the phone's layout, wide enough that the card floats by the finger. */
/**
 * Short screens, where the list's heading and the first line meet the tab bar as the chart moves down: a phone 568px
 * tall at 24px text, and a phone on its side. The chart is put from just under the pinned tabs down, a few pixels at a
 * time, and its last year pressed at each step.
 */
async function checkShort(
  engine,
  browser,
) {
  for (const [width, height, textSize] of [
    [320, 568, 24],
    [667, 375, 16],
    [568, 320, 16],
  ]) {
    const { context, page, chart } = await openGoals(browser, { width, height }, textSize)
    let held = 0
    for (let offset = -90; offset <= 72; offset += 6) {
      await chart.evaluate(letGo)
      await chart.evaluate((svg, off) => {
        const tabs = [...document.querySelectorAll('[class*="nav"]')].filter(
          (el) => getComputedStyle(el).position === 'sticky' && el.getBoundingClientRect().height < 200,
        )
        const top = Math.max(
          document.querySelector('header').getBoundingClientRect().bottom,
          ...tabs.map((el) => el.getBoundingClientRect().bottom),
        )
        window.scrollBy(0, svg.getBoundingClientRect().top - (top + off))
      }, offset)
      const box = await chart.boundingBox()
      const x = LAST(box)
      const y = Math.min(box.y + box.height * 0.5, height - 90)
      const onChart = await chart.evaluate((svg, [px, py]) => svg.contains(document.elementFromPoint(px, py)), [x, y])
      if (!onChart) continue
      await page.touchscreen.tap(x, y)
      await page.waitForTimeout(SETTLE_MS)
      const measured = await page.evaluate(measurePress, true)
      if (measured.heldBack) held += 1
      // Whichever year the tap reaches near the screen's foot: this sweep is about where the card may go, not the ended note.
      report(`${engine} ${width}x${height}, ${textSize}px text, chart ${offset}px under the tabs`, measured, 'any')
    }
    console.log(`       ${engine} ${width}x${height}: ${held} presses with the card held back`)
    await context.close()
  }
}

async function checkTablet(
  engine,
  browser,
) {
  // Short enough that the list under the chart is cut, so there is a card to measure. The app keeps the phone's tab bar's
  // room free on a tablet too, which has none, so a list that ends within 64px of the screen's foot still counts as cut.
  const { context, page, chart } = await openGoals(browser, { width: 820, height: 800 }, 16)
  await chart.evaluate(PLACES.low)
  const box = await chart.boundingBox()
  await page.touchscreen.tap(LAST(box), box.y + box.height * 0.5)
  await page.waitForTimeout(SETTLE_MS)
  report(`${engine} 820px tablet, last year`, await page.evaluate(measurePress, false), 'last')
  await context.close()
}

/** Hovers the chart on a computer, where a phone's change must not reach. */
async function checkWide(
  engine,
  browser,
) {
  const { context, page, chart } = await openGoals(browser, { width: 1280, height: 800 }, 16)
  await chart.scrollIntoViewIfNeeded()
  const box = await chart.boundingBox()
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5)
  await page.waitForTimeout(SETTLE_MS)
  const wrong = await page.evaluate(measureHover)
  console.log(`  ${wrong.length ? 'FAIL' : 'ok  '} ${engine} 1280px, hovered: ${wrong.join('; ') || 'as before'}`)
  failures.push(...wrong.map((problem) => `${engine} 1280px: ${problem}`))
  await context.close()
}

async function checkEngine(engine) {
  const browser = await launchOnDay(LAUNCH[engine])
  try {
    let none = 0
    for (const textSize of TEXT_SIZES) await checkPhone(engine, browser, textSize, { places: ['top', 'low', 'high'] })
    // Two and four plans too: lists short enough to be whole on screen with the chart.
    for (const count of [2, 4, 6])
      for (const textSize of TEXT_SIZES)
        none += (
          await checkPhone(engine, browser, textSize, { count, widths: [LIST_WIDTH], places: ['list', 'low', 'high'] })
        ).none
    if (!none) failures.push(`${engine}: no press had the list whole, so the card's giving way was never checked`)
    if (engine === 'chromium') for (const count of [2, 6]) await checkSlide(browser, LIST_WIDTH, count)
    // The chart where the card's place flips between above it and under a phone's row.
    if (engine === 'chromium') for (const width of [320, 393]) await checkSlide(browser, width, 6, NAMES, true)
    // Long names whose rows take a line more at some years, which grows the list over the edge as the finger moves.
    if (engine === 'chromium') await checkSlide(browser, LIST_WIDTH, 4, NAMES)
    await checkEndingApart(engine, browser)
    await checkBelowZero(engine, browser)
    await checkShort(engine, browser)
    await checkTablet(engine, browser)
    await checkWide(engine, browser)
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
  for (const engine of ENGINES) await checkEngine(engine)
} finally {
  try {
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    /* already exited */
  }
}
// Everything that failed, including what no case line printed (a page error, a run that measured nothing).
for (const failure of failures) if (!failure.includes('px')) console.log(`  FAIL ${failure}`)
console.log(failures.length ? `\n${failures.length} failed` : '\nAll good')
process.exit(failures.length ? 1 : 0)
