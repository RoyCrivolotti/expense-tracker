import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { reachUnder, samePlacement } from './dockedPanel'
import { RING_REACH } from './extremes'
import { bandOfCard, measureBars, PANEL_GAP, roomAround, visibleBand, type Bars } from './screenBand'

export type TooltipSide = 'above' | 'below'

/**
 * How much more room the other side must have than staying takes before a panel changes side: so a chart near the top,
 * where the room above is about what the panel needs, does not send it from one side to the other as the page moves.
 */
const SIDE_MARGIN = 8

/** How much less the other side must cut off, in pixels, before a panel that no longer fits swaps to it. */
const FLIP_MARGIN = 24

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
  /**
   * How far below the chart what the panel goes under reaches: 0 where there is nothing of the kind. Under zero for a
   * panel kept inside its card, which is moved that far back over the chart.
   */
  past: number
  /** May lie over the app's header, and so is drawn over it. */
  overHeader: boolean
}

/** Where a panel is until it has been measured. */
const UNMEASURED: TooltipPlacement = { side: 'above', maxHeight: null, squeezed: false, past: 0, overHeader: false }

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
 * Where a panel kept inside its chart's card goes: as far back over the chart as what does not fit beside it, with the
 * same gap to the card's edge as to the chart. It goes where it hides the fewest of the points it is about (`points`, as
 * heights in the drawing): to either side, the one with the room where that is the same, and up over the header where
 * neither side is clear of them. Where even that hides one it still keeps to its card: the panel states the figures of
 * the points under it, and nothing states a control under it. While the page is `moving`, going somewhere else takes the
 * margin more than staying does.
 */
function placeInside(
  chart: HTMLElement,
  panel: HTMLElement,
  bars: Bars,
  held: TooltipPlacement | null,
  points: readonly number[],
  moving: boolean,
): TooltipPlacement {
  const box = chart.getBoundingClientRect()
  const tall = panel.offsetHeight
  // The drawing starts under the chart's own padding, and the panel is placed from its edge.
  const padding = parseFloat(getComputedStyle(chart).paddingTop) || 0
  const marks = points.map((y) => y + padding)
  const need = tall + 2 * bars.gap
  const bandOf = (overHeader: boolean) => bandOfCard(chart, visibleBand(bars, overHeader))
  const band = bandOf(false)
  const at = (
    side: TooltipSide,
    raised = false,
  ) => {
    const past = Math.min(0, Math.floor(roomAround(box, raised ? bandOf(true) : band)[side] - need))
    const top = side === 'above' ? -bars.gap - past - tall : box.height + bars.gap + past
    const overHeader = raised || box.top + top < band.top
    const stays = held?.side === side && held.overHeader === overHeader
    const reach = RING_REACH + (moving && !stays ? SIDE_MARGIN : 0)
    // Taller than what shows of its card, it would reach out of the card's foot from above.
    const leaves = side === 'above' && box.top + top + tall > band.bottom
    const hides = leaves ? Infinity : marks.filter((y) => y > top - reach && y < top + tall + reach).length
    return { side, maxHeight: null, squeezed: false, past, overHeader, hides }
  }
  const sides = { above: at('above'), below: at('below') }
  const roomy = sides[chooseSide(held?.side ?? null, roomAround(box, band), need)]
  const places = [roomy, sides.above, sides.below, at('above', true)]
  const fewest = Math.min(...places.map(({ hides }) => hides))
  return places.find(({ hides }) => hides === fewest) ?? roomy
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
  inside: readonly number[] | undefined,
  moving: boolean,
) {
  const box = chart?.current
  const el = panel.current
  if (!box || !el) return
  bars.current ??= measureBars()
  const report = (next: TooltipPlacement) => {
    if (held.current && samePlacement(held.current, next)) return
    held.current = next
    setPlacement(next)
  }
  const current = held.current?.side ?? null
  if (inside) return report(placeInside(box, el, bars.current, held.current, inside, moving))
  // A panel that keeps above its chart may cover the header while it shows, so it has the room down from the status bar.
  const chartBox = box.getBoundingClientRect()
  const past = reachUnder(chartBox, under?.current)
  const room = roomAround({ top: chartBox.top, bottom: chartBox.bottom + past }, visibleBand(bars.current, keepAbove))
  const rawHeight = el.scrollHeight
  const { minPanel, gap } = bars.current
  const kept = () => (under ? sideGoingPast : sideKeepingAbove)(room, rawHeight, minPanel, gap, current)
  const side = keepAbove ? kept() : chooseSide(current, room, rawHeight + gap)
  const maxHeight = capHeight(room[side], rawHeight, floorFor(keepAbove, room[side], minPanel, gap), gap)
  report({ side, maxHeight, squeezed: maxHeight !== null && maxHeight < minPanel / 2, past, overHeader: keepAbove })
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
  inside?: readonly number[],
): TooltipPlacement {
  const [placement, setPlacement] = useState<TooltipPlacement>(UNMEASURED)
  const held = useRef<TooltipPlacement | null>(null)
  const bars = useRef<Bars | null>(null)
  // Before paint, so the panel is never seen on the wrong side first, and again when what it
  // shows changes, since that changes its height.
  useLayoutEffect(() => {
    void content
    settleSide(chart, panel, held, bars, setPlacement, keepAbove, under, inside, false)
  }, [chart, panel, content, keepAbove, under, inside])
  useEffect(() => {
    // A frame at most: the room changes as the page moves, and reading it once per frame is
    // cheap, where a state update per scroll event would not be.
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        settleSide(chart, panel, held, bars, setPlacement, keepAbove, under, inside, true)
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
  }, [chart, panel, keepAbove, under, inside])
  return placement
}
