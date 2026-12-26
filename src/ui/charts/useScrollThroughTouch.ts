import { useEffect, useRef, type RefObject } from 'react'
import { HOLD_MS, intentAfterMove, intentAtStart, isOpen, readAt, type TouchIntent } from './chartGesture'

interface Held {
  id: number
  from: { x: number; y: number }
  at: { x: number; y: number }
  intent: TouchIntent
}

/** The width of the page, which the screen's borders are measured from; a pinch does not change it. */
function screenWidth(): number {
  return document.documentElement.clientWidth
}

type Read = (
  clientX: number,
  clientY: number,
  svg: SVGSVGElement,
) => void

/** Follows the touches that land on `svg` and reads where they mean to; the answer stops it. */
function followTouches(
  svg: SVGSVGElement,
  read: Read,
): () => void {
  let held: Held | null = null
  let timer = 0
  const readHere = () => {
    if (held) read(readAt(held.at.x, svg.getBoundingClientRect(), screenWidth()), held.at.y, svg)
  }
  const decide = (intent: TouchIntent) => {
    if (!held) return
    held.intent = intent
    if (!isOpen(intent)) window.clearTimeout(timer)
    if (intent === 'read') readHere()
  }
  const onHold = () => {
    // At a border the end is read and nothing more is claimed: a finger that goes on from there is still the phone's.
    if (held?.intent === 'edge') readHere()
    else decide('read')
  }
  const drop = () => {
    window.clearTimeout(timer)
    held = null
  }
  const onStart = (e: TouchEvent) => {
    const touch = e.changedTouches[0]
    // A second finger is a pinch: neither finger reads.
    if (!touch || e.touches.length > 1) return drop()
    const from = { x: touch.clientX, y: touch.clientY }
    held = { id: touch.identifier, from, at: from, intent: intentAtStart(from.x, screenWidth()) }
    timer = window.setTimeout(onHold, HOLD_MS)
  }
  const onMove = (e: TouchEvent) => {
    const touch = [...e.changedTouches].find((t) => t.identifier === held?.id)
    if (!held || !touch) return
    held.at = { x: touch.clientX, y: touch.clientY }
    decide(intentAfterMove(held.intent, held.from, held.at))
    if (held.intent === 'read' && e.cancelable) e.preventDefault()
  }
  const onEnd = (e: TouchEvent) => {
    if (!held) return
    const tapped = isOpen(held.intent)
    if (tapped) readHere()
    // The mouse events a browser makes up after a tap would put the focus on the chart and a pointer over it.
    if ((tapped || held.intent === 'read') && e.cancelable) e.preventDefault()
    drop()
  }
  svg.addEventListener('touchstart', onStart, { passive: true })
  svg.addEventListener('touchmove', onMove, { passive: false })
  svg.addEventListener('touchend', onEnd, { passive: false })
  svg.addEventListener('touchcancel', drop)
  return () => {
    drop()
    svg.removeEventListener('touchstart', onStart)
    svg.removeEventListener('touchmove', onMove)
    svg.removeEventListener('touchend', onEnd)
    svg.removeEventListener('touchcancel', drop)
  }
}

/**
 * Reads a chart by touch without holding the page still: see `chartGesture` for which touches read it and which scroll
 * the page. `read` is given each place the finger reads.
 *
 * Touch events and not pointer events, since only a `touchmove` that is refused in time keeps the page from scrolling
 * under a slide, and listened to directly, since React's own listeners are passive and cannot refuse one. The chart
 * needs `touch-action: pan-y`, which leaves up and down to the browser until a slide is claimed here.
 */
export function useScrollThroughTouch(
  target: RefObject<SVGSVGElement | null>,
  enabled: boolean,
  read: Read,
) {
  const latest = useRef(read)
  useEffect(() => {
    latest.current = read
  })
  useEffect(() => {
    const svg = target.current
    if (!enabled || !svg) return undefined
    return followTouches(svg, (x, y, on) => latest.current(x, y, on))
  }, [target, enabled])
}
