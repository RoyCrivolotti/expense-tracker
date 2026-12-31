import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { measureBars, visibleBand, type Bars } from '#src/ui/charts/useTooltipSide.ts'

/**
 * How far inside the band a list the card stands in for must come before the card gives way to it. A list that has
 * been whole stays so until a row is cut at all; one that was cut must clear the band's edges by this much. So a list
 * on the edge, or one whose row gains a line as the finger moves to a year with "(ended 2056)", cannot switch the card
 * on and off on every frame.
 */
export const READABLE_MARGIN = 8

/** Slack for a row that sits exactly on an edge and measures a fraction over it. */
const EDGE_SLACK = 0.5

/**
 * The rows the card must not cover: the year heading and each line's row, not the purchase breakdown under them.
 */
export function listRows(wrap: HTMLElement): HTMLElement[] {
  return [...wrap.querySelectorAll<HTMLElement>(':scope > p, :scope > ul > li')]
}

function pinned(el: Element): boolean {
  const position = getComputedStyle(el).position
  return position === 'sticky' || position === 'fixed'
}

/**
 * The bottom of what is pinned under the header at `x`, such as the Goals tabs, or `top` where nothing is. Found by
 * what is drawn there, not by name, and followed down a stack of pinned bars; the card itself never counts.
 */
export function pinnedBottom(
  x: number,
  top: number,
): number {
  if (typeof document.elementsFromPoint !== 'function') return top
  let bottom = top
  for (let i = 0; i < 4; i++) {
    const stack = document.elementsFromPoint(x, bottom + 1).filter((el) => !el.closest('[role="tooltip"]'))
    const bar = stack.find((el) => pinned(el) && el.getBoundingClientRect().bottom > bottom + 1)
    if (!bar) return bottom
    bottom = bar.getBoundingClientRect().bottom
  }
  return bottom
}

/**
 * The top of what is pinned over the bottom of the screen at `x`, such as the tab bar with its border, or `bottom` where
 * nothing is: the bar's own box, which the probe that measures its height does not include the border of.
 */
export function pinnedTop(
  x: number,
  bottom: number,
): number {
  if (typeof document.elementsFromPoint !== 'function') return bottom
  let top = bottom
  for (let i = 0; i < 4; i++) {
    const stack = document.elementsFromPoint(x, top - 1).filter((el) => !el.closest('[role="tooltip"]'))
    const bar = stack.find((el) => pinned(el) && el.getBoundingClientRect().top < top - EDGE_SLACK)
    if (!bar) return top
    top = bar.getBoundingClientRect().top
  }
  return top
}

/** Whether every row lies inside the band, `margin` clear of its edges (negative: allowed over them by that much). */
export function rowsInside(
  rows: readonly HTMLElement[],
  band: { top: number; bottom: number },
  margin: number,
): boolean {
  if (rows.length === 0) return false
  return rows.every((row) => {
    const box = row.getBoundingClientRect()
    return box.height > 0 && box.top >= band.top + margin && box.bottom <= band.bottom - margin
  })
}

/** Whether the list can be read now, given whether it could be a moment ago (`held`) or that the press has just begun. */
/** The first line of a row's words, where a reader starts it; the row's own box where lines cannot be measured. */
function firstLine(row: HTMLElement): { top: number; bottom: number } | null {
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  let text = walker.nextNode()
  while (text && !text.textContent?.trim()) text = walker.nextNode()
  if (!text) return null
  const range = document.createRange()
  range.selectNodeContents(text)
  const line = typeof range.getClientRects === 'function' ? range.getClientRects()[0] : undefined
  const box = line ?? row.getBoundingClientRect()
  return box.height > 0 ? box : null
}

/**
 * Whether a line of the list can be read: a line row (not the year heading alone) with its first line of words whole
 * inside the band. One that was in sight stays so while that line is within the margin of the band, so a row on the
 * edge cannot switch the card on and off.
 */
export function rowsInSight(
  rows: readonly HTMLElement[],
  band: { top: number; bottom: number },
  held: boolean,
): boolean {
  return rows.some((row) => {
    if (row.tagName !== 'LI') return false
    const line = firstLine(row)
    if (!line) return false
    return held
      ? line.bottom > band.top - READABLE_MARGIN && line.top < band.bottom + READABLE_MARGIN
      : line.top >= band.top - EDGE_SLACK && line.bottom <= band.bottom + EDGE_SLACK
  })
}

/** The list as the card reads it: whole in sight, partly in sight, or out of sight altogether. */
export type ListSight = 'whole' | 'part' | 'none'

/**
 * Where the list is now, given where it was a moment ago (`held`), or the first press. Each change it can go back on
 * takes the margin: a cut list must clear the edges by it to count as whole, and a list in sight must be that far out
 * of the band to count as gone. A list counts as in sight once a line of it can be read (`rowsInSight`): the year
 * heading or a sliver of a row is not enough to take the card away.
 */
function sightNow(
  wrap: HTMLElement,
  bars: Bars,
  held: ListSight | null,
): ListSight {
  const rows = listRows(wrap)
  const band = visibleBand(bars)
  const box = wrap.getBoundingClientRect()
  const x = box.left + box.width / 2
  const inside = { top: pinnedBottom(x, band.top), bottom: pinnedTop(x, band.bottom) }
  // At the first press, and while the list is whole, a row only has to be inside; a cut list has to clear the edges.
  if (rowsInside(rows, inside, held === null || held === 'whole' ? -EDGE_SLACK : READABLE_MARGIN)) return 'whole'
  return rowsInSight(rows, inside, held === 'part' || held === 'whole') ? 'part' : 'none'
}

/**
 * Where the list under the chart is while a year is pressed: whole inside the part of the screen the app's bars leave
 * free (its year heading and every line's row, below whatever is pinned under the header and above the tab bar), partly
 * in sight, or out of sight. Whole, the phone's card has nothing to add and is not shown; partly in sight, the card may
 * not be drawn over it. 'none' while nothing is pressed, and where nothing can be measured.
 *
 * Every decision is drawn in the frame it is made for. As a press begins and whenever `rows` changes (the year pressed,
 * or what the list holds), it is made in a layout effect, before paint, so a list that grows over the edge as the
 * finger moves has its card in the same frame. When the page scrolls, the visible area changes or anything resizes, it
 * is made in that frame and drawn at once (`flushSync`) rather than at React's next turn. What was decided carries over
 * from one press to the next, so a press that ends and starts again as the finger moves cannot decide afresh, without
 * the margin, on every frame.
 */
export function useListReadable(
  list: RefObject<HTMLElement | null>,
  pressing: boolean,
  rows: unknown,
): ListSight {
  const [sight, setSight] = useState<ListSight>('none')
  const held = useRef<ListSight | null>(null)
  const bars = useRef<Bars | null>(null)
  useLayoutEffect(() => {
    void rows
    if (!pressing || !list.current) return
    bars.current ??= measureBars()
    const now = sightNow(list.current, bars.current, held.current)
    held.current = now
    setSight(now)
  }, [pressing, list, rows])
  useEffect(() => {
    const wrap = list.current
    if (!pressing || !wrap) return undefined
    let frame = 0
    const settle = () => {
      frame = 0
      bars.current ??= measureBars()
      const now = sightNow(wrap, bars.current, held.current)
      if (now === held.current) return
      held.current = now
      flushSync(() => setSight(now))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(settle)
    }
    // A rotation, the browser's toolbar or the text size can change the bars, so they are measured again.
    const resized = () => {
      bars.current = null
      schedule()
    }
    const vv = window.visualViewport
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', resized)
    vv?.addEventListener('resize', resized)
    vv?.addEventListener('scroll', schedule)
    // The list growing or shrinking, or anything above it doing so and moving it, as a purchase year's breakdown does.
    // Its report comes after layout and before paint, so it decides there and then.
    const grows = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => settle())
    grows?.observe(wrap)
    grows?.observe(document.documentElement)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', resized)
      vv?.removeEventListener('resize', resized)
      vv?.removeEventListener('scroll', schedule)
      grows?.disconnect()
    }
  }, [pressing, list])
  return pressing ? sight : 'none'
}
