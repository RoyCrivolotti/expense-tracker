import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { sideOfPoints, sizeAs, type ReadingPoints } from './besidePoints'
import { reachUnder, samePlacement } from './dockedPanel'
import { RING_REACH } from './extremes'
import { bandOfCard, measureBars, roomAround, visibleBand, type Bars } from './screenBand'
import { capHeight, chooseSide, SIDE_MARGIN, sideGoingPast, sideKeepingAbove, type TooltipSide } from './tooltipSides'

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
  /** Drawn no wider than its rows, at this end of the chart, beside the points it would hide at full width. */
  beside: 'left' | 'right' | null
}

/** Where a panel is until it has been measured. */
const UNMEASURED: TooltipPlacement = {
  side: 'above',
  maxHeight: null,
  squeezed: false,
  past: 0,
  overHeader: false,
  beside: null,
}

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
 * same gap to the card's edge as to the chart. It goes where it hides the fewest of the points it is about: to either
 * side, the one with the room where that is the same, and up over the header where neither side is clear of them. Where
 * even that hides one, it is drawn beside them, no wider than its rows. With no room for that either it still keeps to its
 * card: the panel states the figures of the points under it, and nothing states a control under it. While the page is
 * `moving`, going somewhere else takes the margin more than staying does.
 */
function placeInside(
  chart: HTMLElement,
  panel: HTMLElement,
  bars: Bars,
  held: TooltipPlacement | null,
  points: ReadingPoints,
  moving: boolean,
): TooltipPlacement {
  const box = chart.getBoundingClientRect()
  // The drawing starts under the chart's own padding, and the panel is placed from its edge.
  const padding = parseFloat(getComputedStyle(chart).paddingTop) || 0
  const marks = points.heights.map((y) => y + padding)
  const bandOf = (overHeader: boolean) => bandOfCard(chart, visibleBand(bars, overHeader))
  const band = bandOf(false)
  const at = (
    tall: number,
    side: TooltipSide,
    raised = false,
  ) => {
    const room = roomAround(box, raised ? bandOf(true) : band)[side]
    const past = Math.min(0, Math.floor(room - tall - 2 * bars.gap))
    const top = side === 'above' ? -bars.gap - past - tall : box.height + bars.gap + past
    const overHeader = raised || box.top + top < band.top
    const stays = held?.side === side && held.overHeader === overHeader
    const reach = RING_REACH + (moving && !stays ? SIDE_MARGIN : 0)
    // Taller than what shows of its card, it would reach out of the card's foot from above.
    const leaves = side === 'above' && box.top + top + tall > band.bottom
    const hides = leaves ? Infinity : marks.filter((y) => y > top - reach && y < top + tall + reach).length
    return { side, maxHeight: null, squeezed: false, past, overHeader, beside: null, hides }
  }
  /** Where a panel this tall can go, the side with the room first. */
  const placesFor = (tall: number) => {
    const roomy = chooseSide(held?.side ?? null, roomAround(box, band), tall + 2 * bars.gap)
    return [at(tall, roomy), at(tall, 'above'), at(tall, 'below'), at(tall, 'above', true)] as const
  }
  const wide = placesFor(sizeAs(panel, false).tall)
  const fewest = Math.min(...wide.map(({ hides }) => hides))
  const best = wide.find(({ hides }) => hides === fewest) ?? wide[0]
  if (fewest === 0) return best
  const { tall, reach } = sizeAs(panel, true)
  const beside = sideOfPoints(chart.clientWidth, reach, points.x)
  if (!beside) return best
  const narrow = placesFor(tall)
  return { ...(narrow.find(({ hides }) => hides < Infinity) ?? narrow[0]), beside }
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
  inside: ReadingPoints | undefined,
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
  const squeezed = maxHeight !== null && maxHeight < minPanel / 2
  report({ side, maxHeight, squeezed, past, overHeader: keepAbove, beside: null })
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
  inside?: ReadingPoints,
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
