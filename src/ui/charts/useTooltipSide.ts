import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { reachUnder, samePlacement } from './dockedPanel'

export type TooltipSide = 'above' | 'below'

// The app's own bars cover the ends of the screen: the header, and on a phone the tab bar. A
// chart sitting against one of them has no room on that side, however far the page goes.
const HEADER_HEIGHT = 'calc(3.8rem + env(safe-area-inset-top, 0px))'
const TAB_BAR_HEIGHT = 'calc(var(--exp-bottom-bar, 4rem) + env(safe-area-inset-bottom, 0px))'
/** The status bar and the notch above the page, which nothing of the app's may cover. */
const SAFE_TOP = 'env(safe-area-inset-top, 0px)'

/** The least a panel is ever shrunk to: enough for its title and a couple of rows. Below this, a
 *  sliver that scrolls is worse than a slightly bigger box that clips into a bar. */
const MIN_PANEL_HEIGHT = '6.5rem'

/**
 * The gap the panel keeps from the chart (`.tooltipAbove` / `.tooltipBelow`), which its height does not include: 6px at
 * the usual text size, and measured, since it grows with the text and a cap that took 6px off left a larger card 3px
 * under the header.
 */
const PANEL_GAP_CSS = '0.375rem'
const PANEL_GAP = 6

/**
 * How much more room above a panel kept below must find before it goes back above: so a chart near the top, where the
 * room above is about what the panel needs, does not send it from one side to the other as the page moves.
 */
const SIDE_MARGIN = 8

/** How much less the other side must cut off, in pixels, before a panel that no longer fits swaps to it. */
const FLIP_MARGIN = 24

/** A CSS length in pixels, by laying it out: env() read back from a custom property is unreliable. */
function lengthPx(css: string): number {
  const probe = document.createElement('div')
  probe.style.cssText = `position:fixed;top:0;visibility:hidden;pointer-events:none;height:${css}`
  // What it measures, for a test that lays nothing out to answer for it.
  probe.dataset.length = css
  document.body.appendChild(probe)
  const px = probe.getBoundingClientRect().height
  probe.remove()
  return px
}

/** How much of the screen each bar covers, and the floor a panel is never shrunk past. Laid out to
 *  measure, so kept while nothing resizes. */
export interface Bars {
  header: number
  tabBar: number
  minPanel: number
  gap: number
  safeTop: number
}

export function measureBars(): Bars {
  return {
    header: lengthPx(HEADER_HEIGHT),
    tabBar: lengthPx(TAB_BAR_HEIGHT),
    minPanel: lengthPx(MIN_PANEL_HEIGHT),
    gap: lengthPx(PANEL_GAP_CSS),
    safeTop: lengthPx(SAFE_TOP),
  }
}

/**
 * The part of the screen the app's bars leave free, in client coordinates. `overHeader` counts the header's room too,
 * down from the status bar, for a panel drawn over the header (`.tooltipOverHeader`).
 */
export function visibleBand(
  bars: Bars = measureBars(),
  overHeader = false,
): { top: number; bottom: number } {
  // The visual viewport moves with the toolbar and a pinch, so it is read fresh every time.
  const vv = window.visualViewport
  const offsetTop = vv?.offsetTop ?? 0
  return {
    top: offsetTop + (overHeader ? bars.safeTop : bars.header),
    bottom: offsetTop + (vv?.height ?? window.innerHeight) - bars.tabBar,
  }
}

/** The room above and below a box, inside the free band. */
export function roomAround(
  box: { top: number; bottom: number },
  band = visibleBand(),
): { above: number; below: number } {
  return { above: box.top - band.top, below: band.bottom - box.bottom }
}

/** The side with more room; above when they are equal, which keeps a thumb off the panel. */
export function pickSide(room: { above: number; below: number }): TooltipSide {
  return room.above >= room.below ? 'above' : 'below'
}

/** How much of a panel of height `need` a side would cut off. */
function clipped(
  room: number,
  need: number,
): number {
  return Math.max(0, need - room)
}

/**
 * How tall the panel should be drawn on the side it settled on: `null` while it already fits (the
 * ordinary case, drawn at its natural height), or a cap when it does not, so it scrolls its own
 * rows instead of being drawn over the header or tab bar. The cap never goes below `floor`, even
 * where that still clips a little: a title-only sliver is worse than a small scrollable box.
 */
export function capHeight(
  roomForSide: number,
  need: number,
  floor: number,
  gap = PANEL_GAP,
): number | null {
  const available = roomForSide - gap
  if (need <= available) return null
  return Math.min(need, Math.max(floor, available))
}

/**
 * The side a panel of height `need` should be on, given the side it is on now. A panel that
 * still fits stays where it is. One that no longer fits moves to the other side, but only if
 * that is clearly better, so it does not swap back and forth as the page moves through the
 * middle. When neither side has room the panel is cut off somewhere: the top counts double,
 * since that is where the title is, so a chart in the middle of a short screen gets its panel
 * below it with its last rows under the tab bar, not its title under the header. With no side
 * yet, the one that cuts less, and the one with more room when they cut the same.
 */
export function chooseSide(
  current: TooltipSide | null,
  room: { above: number; below: number },
  need: number,
): TooltipSide {
  const cost = { above: clipped(room.above, need) * 2, below: clipped(room.below, need) }
  if (current === null) {
    if (cost.above === cost.below) return pickSide(room)
    return cost.above < cost.below ? 'above' : 'below'
  }
  const other: TooltipSide = current === 'above' ? 'below' : 'above'
  return cost[other] + FLIP_MARGIN < cost[current] ? other : current
}

/**
 * The side for a panel that keeps above its chart, for a chart whose own list is below it, under the hand: above, capped
 * to scroll its rows where it does not fit (`capHeight`), for as long as above has room for the least a panel is shrunk
 * to. Below only where not even that fits above and below has more room, since a panel cut to a sliver under the header
 * says nothing. It is never hidden.
 */
export function sideKeepingAbove(
  room: { above: number; below: number },
  need: number,
  floor: number,
  gap = PANEL_GAP,
  current: TooltipSide | null = null,
): TooltipSide {
  // Once below, above has to find the margin more before the panel goes back to it.
  const margin = current === 'below' ? SIDE_MARGIN : 0
  return room.above - gap >= Math.min(need, floor) + margin || room.above >= room.below + margin ? 'above' : 'below'
}

/**
 * The side for a panel that goes under something of its own below the chart: above while it fits there whole, else below
 * if it does there, and where it must be cut either way, as `sideKeepingAbove` has it. Changing side takes the margin
 * more room than staying does.
 */
export function sideGoingPast(
  room: { above: number; below: number },
  need: number,
  floor: number,
  gap = PANEL_GAP,
  current: TooltipSide | null = null,
): TooltipSide {
  const whole = (side: TooltipSide) =>
    room[side] - gap >= need + (current !== null && current !== side ? SIDE_MARGIN : 0)
  if (whole('above')) return 'above'
  return whole('below') ? 'below' : sideKeepingAbove(room, need, floor, gap, current)
}

/** Which side a panel is on, and how tall to draw it there. */
export interface TooltipPlacement {
  side: TooltipSide
  maxHeight: number | null
  /** Capped under half the least a panel is shrunk to: too small to hold its title and a row, so not shown. */
  squeezed: boolean
  /** How far below the chart what the panel goes under reaches: 0 where there is nothing of the kind. */
  past: number
}

/** Where a panel is until it has been measured. */
const UNMEASURED: TooltipPlacement = { side: 'above', maxHeight: null, squeezed: false, past: 0 }

/**
 * The least a panel is shrunk to. One that keeps above its chart may cover the header, so above it is the screen's
 * edge, and below it is the tab bar: on a short screen it is capped to the room on its side rather than held at the
 * floor and run off the top or under the bar.
 */
function floorFor(
  kept: boolean,
  roomForSide: number,
  minPanel: number,
  gap: number,
): number {
  return kept ? Math.min(minPanel, Math.max(0, roomForSide - gap)) : minPanel
}

/**
 * Works the placement out from where the chart is now, and reports it only when it changes.
 * `scrollHeight`, not `offsetHeight`, measures how tall the panel wants to be: it reports the full
 * content height regardless of any `max-height` already applied from a previous settle, so a
 * capped panel does not look to `chooseSide` like it has shrunk to fit.
 */
function settleSide(
  chart: RefObject<HTMLElement | null> | undefined,
  panel: RefObject<HTMLElement | null>,
  held: { current: TooltipPlacement | null },
  bars: { current: Bars | null },
  setPlacement: (placement: TooltipPlacement) => void,
  keepAbove: boolean,
  under: RefObject<HTMLElement | null> | undefined,
) {
  const box = chart?.current
  const el = panel.current
  if (!box || !el) return
  bars.current ??= measureBars()
  // A panel that keeps above its chart may cover the header while it shows, so it has the room down from the status bar.
  const chartBox = box.getBoundingClientRect()
  const past = reachUnder(chartBox, under?.current)
  const room = roomAround({ top: chartBox.top, bottom: chartBox.bottom + past }, visibleBand(bars.current, keepAbove))
  const rawHeight = el.scrollHeight
  const { minPanel, gap } = bars.current
  const current = held.current?.side ?? null
  const kept = () => (under ? sideGoingPast : sideKeepingAbove)(room, rawHeight, minPanel, gap, current)
  const side = keepAbove ? kept() : chooseSide(current, room, rawHeight + gap)
  const maxHeight = capHeight(room[side], rawHeight, floorFor(keepAbove, room[side], minPanel, gap), gap)
  const next: TooltipPlacement = { side, maxHeight, squeezed: maxHeight !== null && maxHeight < minPanel / 2, past }
  if (held.current && samePlacement(held.current, next)) return
  held.current = next
  setPlacement(next)
}

/**
 * Where a phone tooltip sits on its chart, and how tall to draw it there. Worked out from where
 * the chart is now, not once when the tooltip opened: a page that scrolls under an open tooltip
 * moves the room from one side to the other, and a side that was right a screen ago can leave the
 * panel under the header. The panel itself sits on the chart's edge by CSS and moves with it, so
 * nothing is stored about where it is; only the side and the cap can change, and only when the
 * room on the current side runs out.
 */
export function useTooltipSide(
  chart: RefObject<HTMLElement | null> | undefined,
  panel: RefObject<HTMLElement | null>,
  content: string,
  keepAbove = false,
  under?: RefObject<HTMLElement | null>,
): TooltipPlacement {
  const [placement, setPlacement] = useState<TooltipPlacement>(UNMEASURED)
  const held = useRef<TooltipPlacement | null>(null)
  const bars = useRef<Bars | null>(null)
  // Before paint, so the panel is never seen on the wrong side first, and again when what it
  // shows changes, since that changes its height.
  useLayoutEffect(() => {
    void content
    settleSide(chart, panel, held, bars, setPlacement, keepAbove, under)
  }, [chart, panel, content, keepAbove, under])
  useEffect(() => {
    // A frame at most: the room changes as the page moves, and reading it once per frame is
    // cheap, where a state update per scroll event would not be.
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        settleSide(chart, panel, held, bars, setPlacement, keepAbove, under)
      })
    }
    // A rotation or the browser's toolbar can change the bars, so they are measured again.
    const resized = () => {
      bars.current = null
      schedule()
    }
    const vv = window.visualViewport
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', resized)
    vv?.addEventListener('resize', resized)
    vv?.addEventListener('scroll', schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', resized)
      vv?.removeEventListener('resize', resized)
      vv?.removeEventListener('scroll', schedule)
    }
  }, [chart, panel, keepAbove, under])
  return placement
}
