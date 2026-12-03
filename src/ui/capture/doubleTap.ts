/** A tap this soon after another, in ms, and this close to it, in px, is the rest of a double tap. */
export const DOUBLE_TAP_MS = 500
const NEAR_PX = 30

/**
 * Drops the second half of a double tap, for a press that puts something else under the finger: a question's answer,
 * the next payment's button, the message's Undo. Only a tap at the same place is dropped. A key press has no place and
 * is left alone.
 */
export function endDoubleTap(first: { clientX: number; clientY: number; detail: number }): void {
  if (first.detail === 0) return
  const drop = (e: MouseEvent) => {
    if (e.detail === 0 || Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > NEAR_PX) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  window.addEventListener('click', drop, true)
  setTimeout(() => window.removeEventListener('click', drop, true), DOUBLE_TAP_MS)
}
