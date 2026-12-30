/** How long the button pressed for the plans may stay disabled (its save waiting on the answer) and still get focus. */
const GIVE_BACK_MS = 2000

/**
 * Focus back on the button pressed for the plans, once they have gone (the sheet in a browser, Apple's in the iPhone app):
 * a form's Save is disabled while its save waits, so it has lost focus to the page, where the next Tab reaches what is
 * behind the form. Only while nothing else has it. For a moment after it is disabled the browser still names the button
 * as having focus, which is not something else taking it: giving up there would leave focus on the page for good.
 */
export function giveFocusBack(to: HTMLElement | null): void {
  if (!to) return
  const until = performance.now() + GIVE_BACK_MS
  const look = () => {
    const active = document.activeElement
    if (!to.isConnected || (active && active !== document.body && active !== to)) return
    if (!(to as HTMLButtonElement).disabled) to.focus()
    else if (performance.now() < until) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}
