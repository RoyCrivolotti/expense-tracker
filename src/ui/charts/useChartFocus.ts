import { useCallback, useRef, useState, type RefObject } from 'react'
import { quarterTurnX } from './chartPointer'
import { useDismissOnOutsidePointer } from './useDismissOnOutsidePointer'
import { useScrollThroughTouch } from './useScrollThroughTouch'

/** The index whose x is nearest, or null when the nearest is further than `reach`. */
export function nearestIndex(
  x: number,
  length: number,
  xForIndex: (i: number) => number,
  reach = Infinity,
): number | null {
  let best: number | null = null
  let bestDist = Infinity
  for (let i = 0; i < length; i++) {
    const d = Math.abs(x - xForIndex(i))
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return bestDist <= reach ? best : null
}

/**
 * The focused index, once the data may have become shorter than what it pointed into. A sticky one shows the last
 * step, and the stored one comes back when the window grows again. Any other is no focus: there is nothing at it to
 * read, and its card would be empty.
 */
function withinLength(
  stored: number | null,
  length: number,
  sticky: boolean,
): number | null {
  if (stored === null || stored < length) return stored
  if (!sticky) return null
  return length > 0 ? length - 1 : stored
}

/** A finger on a chart the page scrolls from is read by its touches (`useScrollThroughTouch`), not its pointer events. */
function isTouch(e: React.PointerEvent): boolean {
  return e.pointerType === 'touch'
}

const NO_SVG: RefObject<SVGSVGElement | null> = { current: null }

/** How far either side of an index a hover reaches it, in CSS pixels, unless a chart says otherwise. */
const HOVER_REACH = 28

export interface ChartFocusOptions {
  /**
   * Keep the focused index until another is picked: leaving the chart, losing focus, tapping
   * elsewhere, Escape and a hover out of reach do not clear it. For a surface that is all chart
   * and its readout, where a value that vanishes when a finger lifts is the wrong thing.
   */
  sticky?: boolean | undefined
  /** The index focused at the start. */
  initial?: number | null | undefined
  /** 1 when the chart is drawn a quarter turn clockwise by an ancestor's transform. */
  turn?: 0 | 1 | undefined
  /** How far either side of an index a hover reaches it, in CSS pixels. A finger or a key always reaches it. */
  hoverReach?: number | undefined
  /**
   * The page scrolls from the chart, and a finger reads it by sliding along it, holding or tapping (`chartGesture`).
   * Without it a finger on the chart always reads, and the page cannot be scrolled from there. Needs `svgRef`.
   */
  scrollThrough?: boolean | undefined
}

/**
 * Hover (desktop), tap (touch) or arrow keys (keyboard) focus on the nearest chart index.
 * `containerRef` is the chart's wrapper: a tap outside it clears the focus, unless it is on the chart's card (`cardRef`).
 */
export function useChartFocus(
  length: number,
  xForIndex: (i: number) => number,
  containerRef: RefObject<HTMLElement | null>,
  options: ChartFocusOptions = {},
  svgRef: RefObject<SVGSVGElement | null> = NO_SVG,
  cardRef?: RefObject<HTMLElement | null>,
) {
  const { sticky = false, initial = null, turn = 0, hoverReach = HOVER_REACH, scrollThrough = false } = options
  const [stored, setActive] = useState<number | null>(initial)
  const active = withinLength(stored, length, sticky)
  // A finger sliding along the chart, from pointer down to up. Between two steps it is
  // still on the chart, so the nearest step stays rather than the tooltip blinking out.
  const dragging = useRef(false)
  // Whether a finger picked the focus. A tap leaves a mouse pointer behind in some browsers (Chrome's touch emulation,
  // at least), which "leaves" the chart as the page scrolls under it: that must not clear a year the finger picked,
  // or scrolling down to the list that reads it would.
  const byFinger = useRef(false)

  const dismiss = useCallback(() => {
    if (!sticky) setActive(null)
  }, [sticky])

  useDismissOnOutsidePointer(containerRef, active != null && !sticky, dismiss, cardRef)

  const pick = useCallback(
    (clientX: number, clientY: number, svg: SVGSVGElement, anywhere: boolean, finger: boolean) => {
      byFinger.current = finger
      if (length === 0) return
      const x = plotX(svg, clientX, clientY, turn)
      if (x === null) return
      // A hover reaches `hoverReach` CSS pixels either side, whatever the viewBox is scaled to.
      const scale = svg.viewBox.baseVal.width / svg.clientWidth
      const next = nearestIndex(x, length, xForIndex, anywhere ? Infinity : hoverReach * scale)
      if (next !== null || !sticky) setActive(next)
    },
    [length, xForIndex, turn, sticky, hoverReach],
  )

  useScrollThroughTouch(svgRef, scrollThrough, (x, y, svg) => pick(x, y, svg, true, true))
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (scrollThrough && isTouch(e)) return
    pick(e.clientX, e.clientY, e.currentTarget, dragging.current, e.pointerType !== 'mouse')
  }

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (scrollThrough && isTouch(e)) return
    if (e.pointerType !== 'mouse') e.preventDefault()
    dragging.current = true
    pick(e.clientX, e.clientY, e.currentTarget, true, e.pointerType !== 'mouse')
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerUp = () => {
    dragging.current = false
  }

  const onPointerLeave = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse' || byFinger.current) return
    dismiss()
  }

  const onKeyDown = keyStepper(length, active, setActive, dismiss)

  return {
    active,
    onPointerMove,
    onPointerDown,
    onPointerUp,
    onPointerCancel: onPointerUp,
    onPointerLeave,
    onKeyDown,
    onBlur: dismiss,
  }
}

/** Arrow keys step to the next index, Home and End to the ends, and Escape clears the focus. */
function keyStepper(
  length: number,
  active: number | null,
  setActive: (index: number) => void,
  dismiss: () => void,
) {
  return (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (length === 0) return
    const last = length - 1
    const step = (next: number) => {
      e.preventDefault()
      setActive(Math.max(0, Math.min(last, next)))
    }
    switch (e.key) {
      case 'ArrowRight':
        step((active ?? -1) + 1)
        break
      case 'ArrowLeft':
        step((active ?? length) - 1)
        break
      case 'Home':
        step(0)
        break
      case 'End':
        step(last)
        break
      case 'Escape':
        dismiss()
        break
      default:
        break
    }
  }
}

/** The pointer's x in viewBox units, or null when the svg has no screen matrix or box to read. */
function plotX(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  turn: 0 | 1,
): number | null {
  if (turn === 1) return quarterTurnX(clientY, svg.getBoundingClientRect(), svg.viewBox.baseVal.width)
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  const pt = svg.createSVGPoint()
  pt.x = clientX
  pt.y = clientY
  return pt.matrixTransform(ctm.inverse()).x
}

/** Everything the hook returns except `active`: spread onto the svg. */
export type ChartFocusHandlers = Omit<ReturnType<typeof useChartFocus>, 'active'>
