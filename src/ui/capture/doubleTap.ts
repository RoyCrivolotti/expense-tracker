/** A tap this soon after another, in ms, and this close to it, in px, is the rest of a double tap. */
export const DOUBLE_TAP_MS = 500
const NEAR_PX = 30

interface Tap {
  clientX: number
  clientY: number
  detail: number
}

const placed = (tap: Tap) => tap.detail > 0 && (tap.clientX !== 0 || tap.clientY !== 0)

/**
 * Drops the second half of a double tap, for a press that puts something else under the finger: a question's answer,
 * the next payment's button, the message's Undo, the save button of the form it opens. Only a tap at the same place is
 * dropped, and a tap anywhere else in between ends it: opening a payment, closing it and tapping its row again is no
 * double tap. A key press has no place and is left alone, and so is a click at 0,0, which is how one made by a program
 * says it has none. `ms` is what is left of the time, for a first tap made a moment ago.
 */
export function endDoubleTap(
  first: Tap,
  ms = DOUBLE_TAP_MS,
): void {
  if (!placed(first)) return
  const over = () => window.removeEventListener('click', drop, true)
  const drop = (e: MouseEvent) => {
    if (!placed(e)) return
    if (Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > NEAR_PX) return over()
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  window.addEventListener('click', drop, true)
  setTimeout(over, ms)
}
