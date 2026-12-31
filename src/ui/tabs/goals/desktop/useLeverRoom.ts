import { useLayoutEffect, type RefObject } from 'react'
import { watchFocusInside } from '#src/ui/hooks/watchFocusInside.ts'
import { leverNeed, rowColumns, type LeverNeed } from './leverColumns'
import styles from './planDesktop.module.css'

/** The height of screen, in the page's text size, that leaves the chart and its legend above a bar held at the bottom. */
const HELD_REM = 50

const px = (length: string) => parseFloat(length) || 0

/**
 * How wide a part of a figure is with all of its text, though its column may be cutting it now. A field's own width
 * stops at its column's, and what is typed in it does not.
 */
function wholeWidth(part: HTMLElement): number {
  const { marginLeft, marginRight, borderLeftWidth, borderRightWidth } = getComputedStyle(part)
  const box =
    part instanceof HTMLInputElement
      ? part.scrollWidth + px(borderLeftWidth) + px(borderRightWidth)
      : part.getBoundingClientRect().width
  return box + px(marginLeft) + px(marginRight)
}

/** What a lever's name and figure need, read so that it comes out the same in one row and in two. */
function needOf(lever: HTMLElement): LeverNeed {
  const head = lever.querySelector<HTMLElement>(`.${styles.leverHead}`)
  const name = lever.querySelector<HTMLElement>(`.${styles.leverLabel}`)
  const star = lever.querySelector<HTMLElement>('[data-star]')
  const figure = lever.querySelector<HTMLElement>(`.${styles.leverValue}`)
  const parts = figure ? [...figure.children].filter((part) => part instanceof HTMLElement) : []
  const gaps = figure ? px(getComputedStyle(figure).columnGap) * Math.max(0, parts.length - 1) : 0
  return leverNeed(
    // A pixel over, here and for the figure, since the browser gives these widths rounded and cuts for a fraction of one.
    (name?.scrollWidth ?? 0) + 1,
    head && star ? star.getBoundingClientRect().width + px(getComputedStyle(head).columnGap) : 0,
    parts.reduce((sum, part) => sum + wholeWidth(part), gaps) + 1,
  )
}

/** Writes only what changed: any write is a change to the page, which WebKit's scroll anchoring can answer by moving it. */
function write(
  element: HTMLElement,
  attribute: string,
  value: string | null,
): void {
  if (element.getAttribute(attribute) === value) return
  if (value === null) element.removeAttribute(attribute)
  else element.setAttribute(attribute, value)
}

function writeProperty(
  element: HTMLElement,
  property: string,
  value: string,
): void {
  if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value)
}

/** Lays the levers in one row if they fit it, and says whether they do. */
function layOut(bar: HTMLElement): boolean {
  const grid = bar.querySelector<HTMLElement>(`.${styles.leverGrid}`)
  if (!grid) return false
  const needs = [...grid.querySelectorAll<HTMLElement>(`.${styles.lever}`)].map(needOf)
  const room = grid.getBoundingClientRect().width
  const columns = needs.length === 0 ? '1fr' : rowColumns(needs, room, px(getComputedStyle(grid).columnGap))
  writeProperty(bar, '--lever-least', `${Math.max(0, ...needs.map((need) => need.whole))}px`)
  if (columns !== null) writeProperty(bar, '--lever-columns', columns)
  write(bar, 'data-room', columns === null ? 'wrap' : 'row')
  return columns !== null
}

/** Where a bar may stay over the page: under the header, and along the bottom edge as well on a tall enough screen. */
function stuckAt(row: boolean): 'top' | 'edges' | null {
  if (!row) return null
  const rootPx = px(getComputedStyle(document.documentElement).fontSize)
  // To the pixel: 110% text is 880.0000000000001px here and 880 in the stylesheet.
  return window.innerHeight >= Math.floor(HELD_REM * rootPx) ? 'edges' : 'top'
}

/**
 * Calls `decide` as fonts land: those on their way now, and any the page asks for later. By the `ready` promise, which
 * is a new one for each round of loading, because Safari never fires `loadingdone`.
 */
function watchFonts(decide: () => void): () => void {
  // jsdom has no document.fonts.
  if (!('fonts' in document)) return () => {}
  const { fonts } = document
  let watching = true
  const landed = () => {
    if (watching) decide()
  }
  const wait = () => void fonts.ready.then(landed)
  wait()
  fonts.addEventListener('loading', wait)
  return () => {
    watching = false
    fonts.removeEventListener('loading', wait)
  }
}

/**
 * Calls `decide` for everything that can change what the levers need or the room they have, in time for the next paint:
 * the window's size, a figure typed, a slider moved, a lever starred in or out, the app's font landing late.
 */
function watchRoom(
  bar: HTMLElement,
  decide: () => void,
): () => void {
  window.addEventListener('resize', decide)
  // What changes the bar without the window: a scroll bar that comes, the page's text size. In the next frame, because
  // the decision changes the height being observed, which the browser reports as an error in the same one.
  let frame = 0
  const later = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(decide)
  }
  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(later) : null
  size?.observe(bar)
  // The bar's own attributes are what deciding writes, so a change of those is not one to decide on.
  const contents = new MutationObserver((records) => {
    if (records.some((record) => record.target !== bar)) decide()
  })
  contents.observe(bar, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ['value', 'style'],
  })
  const stopFonts = watchFonts(decide)
  return () => {
    window.removeEventListener('resize', decide)
    cancelAnimationFrame(frame)
    size?.disconnect()
    contents.disconnect()
    stopFonts()
  }
}

/** Says when a slider in the bar is taken hold of and when it is let go, wherever the pointer is by then. */
function watchSliding(
  bar: HTMLElement,
  onChange: (sliding: boolean) => void,
): () => void {
  const press = (event: PointerEvent) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'range') onChange(true)
  }
  const release = () => onChange(false)
  bar.addEventListener('pointerdown', press)
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', release)
  return () => {
    bar.removeEventListener('pointerdown', press)
    window.removeEventListener('pointerup', release)
    window.removeEventListener('pointercancel', release)
  }
}

/**
 * Lays the levers out from what their text needs (leverColumns.ts), and says so on the bar for the stylesheet:
 *
 * - `data-room` is `row` or `wrap`, with the row's columns in `--lever-columns` and the least width of a wrapped one in
 *   `--lever-least`. A width in the stylesheet cannot do this: a media query counts rem at the browser's own text size,
 *   so larger text on the page cut a million to "1.000", and a width measured with one machine's font is a few pixels
 *   wrong with another's. A container query would do for the text size, but a size container in the stuck bar made
 *   WebKit move the page when a figure took focus.
 * - `data-stuck` is there while the bar may stay over the page. Wrapped it is twice as tall and would cover the chart's
 *   legend, so then it goes by with the page. It keeps the place it has while focus is inside, or the field somebody is
 *   typing in would leave the screen as the levers wrapped.
 *
 * Decided before the browser paints: on mount, as the window is resized, and as anything in the bar changes.
 */
export function useLeverRoom(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar) return
    let focusInside = bar.contains(document.activeElement)
    let sliding = false
    const decide = () => {
      // A slider keeps its width while it is dragged: the year under the pointer would change with it, and back.
      if (sliding) return
      const row = layOut(bar)
      if (!focusInside) write(bar, 'data-stuck', stuckAt(row))
    }
    decide()
    const stops = [
      watchRoom(bar, decide),
      watchFocusInside(bar, (inside) => {
        focusInside = inside
        if (!inside) decide()
      }),
      watchSliding(bar, (held) => {
        const letGo = sliding && !held
        sliding = held
        if (letGo) decide()
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [ref])
}
