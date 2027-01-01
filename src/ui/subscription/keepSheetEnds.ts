/** How near its end a sheet counts as showing it: a scroll position can stop a pixel short. */
const END_SLACK_PX = 2

const atEnd = (sheet: HTMLElement): boolean => sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - END_SLACK_PX

/** Whether the middle of `button`, where it is pressed, shows in the sheet. A bar pinned to the foot never scrolls. */
function showsIn(
  sheet: HTMLElement,
  button: HTMLElement | null,
): boolean {
  if (!button || !sheet.contains(button) || button.closest('[data-pinned-foot]')) return false
  const { top, bottom } = button.getBoundingClientRect()
  const box = sheet.getBoundingClientRect()
  return (top + bottom) / 2 > box.top && (top + bottom) / 2 < box.bottom
}

/** How far `button` reaches into the room kept at the sheet's foot, which is the sheet's own padding there. */
function underLine(
  sheet: HTMLElement,
  button: HTMLElement,
): number {
  const room = Number.parseFloat(getComputedStyle(sheet).paddingBottom) || 0
  return button.getBoundingClientRect().bottom - (sheet.getBoundingClientRect().bottom - room)
}

/** Something the person types into: while one in the sheet has focus, where the sheet scrolls is `useFieldReveal`'s. */
const FIELD = 'input, textarea, select, [contenteditable="true"]'

/** The person's own hand on the sheet: from then on it stays where they put it. */
const HER_INPUT = ['pointerdown', 'wheel', 'touchstart'] as const

/**
 * While a line is held over the foot of an open sheet, a sheet that showed its end keeps showing it, so the buttons a
 * form ends with stay above the line. The room the line leaves is padding at the sheet's foot (`Modal.module.css`), and
 * padding alone moves nothing: the sheet stays where it was and the line arrives over its buttons. So each time the room
 * changes (the line arrives, grows taller when the page gets narrower, or in steps as a keyboard comes up) and each time
 * the sheet or the window is resized, the sheet is scrolled to its new end.
 *
 * A sheet that stopped short of its end, with more under the button she pressed, is scrolled only as far as brings
 * `pressed` clear of the line: on a small phone Save can be the last thing in sight, just where the line arrives.
 *
 * It lets go of a sheet only on the person's own input to it (a press, the wheel, a touch, a field focused), never on
 * where a scroll ended: its own scrolls end short of an end that has moved on meanwhile, and are no sign of hers. And it
 * never scrolls while a field in the sheet has focus, which would carry the field off the screen as a keyboard shrinks
 * the view.
 *
 * Read before the line is shown, while the room is still what it was. Returns what stops it.
 */
export function keepSheetEndsInView(pressed: HTMLElement | null = null): () => void {
  const kept = new Map<HTMLElement, 'end' | 'pressed' | null>()
  for (const sheet of document.querySelectorAll<HTMLElement>('[role="dialog"]'))
    kept.set(sheet, atEnd(sheet) ? 'end' : showsIn(sheet, pressed) ? 'pressed' : null)
  if (kept.size === 0) return () => {}
  const typing = (sheet: HTMLElement) => {
    const focused = document.activeElement
    return focused instanceof HTMLElement && sheet.contains(focused) && focused.matches(FIELD)
  }
  const settle = () => {
    for (const [sheet, keep] of kept) {
      if (!keep || !sheet.isConnected || typing(sheet)) continue
      if (keep === 'end') sheet.scrollTop = sheet.scrollHeight
      else if (pressed?.isConnected) sheet.scrollTop += Math.max(0, Math.ceil(underLine(sheet, pressed)))
    }
  }
  const letGo = ({ currentTarget }: Event) => kept.set(currentTarget as HTMLElement, null)
  const onFocus = (event: FocusEvent) => {
    if (event.target instanceof HTMLElement && event.target.matches(FIELD)) letGo(event)
  }
  // The room is published on the page as the line's height (`HeldToasts`' `roomAs`).
  const room = new MutationObserver(settle)
  room.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(settle) : null
  for (const sheet of kept.keys()) {
    sizes?.observe(sheet)
    for (const type of HER_INPUT) sheet.addEventListener(type, letGo, { passive: true })
    sheet.addEventListener('focusin', onFocus)
  }
  window.addEventListener('resize', settle)
  return () => {
    room.disconnect()
    sizes?.disconnect()
    window.removeEventListener('resize', settle)
    for (const sheet of kept.keys()) {
      for (const type of HER_INPUT) sheet.removeEventListener(type, letGo)
      sheet.removeEventListener('focusin', onFocus)
    }
  }
}
