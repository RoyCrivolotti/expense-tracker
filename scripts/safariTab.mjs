/**
 * Tab as Safari moves it unless "Press Tab to highlight each item" is on: past buttons, links, ticks, radios and sliders,
 * except those given a `tabindex` of their own.
 * Playwright's WebKit does so on a Mac, and its Linux build stops at all of them, so on Linux a check that needs the
 * Mac's order gives the page this. It runs after the page's own handlers, as the browser's move does, and leaves a Tab
 * they have taken alone. Two things are not imitated: a date field is one stop here and three there (one for each part),
 * and once the focused element is gone the next Tab starts at the top of the document, not from where that element was.
 */

/** Runs in the page. */
function moveAsSafari() {
  const SKIPPED = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'])
  const stops = (el) => {
    if (el.tabIndex < 0 || el.disabled || el.closest('[inert]') || el.getClientRects().length === 0) return false
    if (getComputedStyle(el).visibility !== 'visible') return false
    if (el.hasAttribute('tabindex')) return true
    return !(el.matches('input') && SKIPPED.has(el.type))
  }
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.altKey || event.defaultPrevented) return
    event.preventDefault()
    const from = document.activeElement
    const all = [...document.querySelectorAll('input, select, textarea, summary, [tabindex]')].filter(stops)
    const side = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING
    const none = !from || from === document.body
    const ahead = all.filter((el) => el !== from && (none || from.compareDocumentPosition(el) & side))
    const next = event.shiftKey ? ahead.at(-1) : ahead[0]
    // Past the last field Safari leaves the page for its own controls.
    if (next) next.focus()
    else from?.blur()
  })
}

/** Gives every page of `context` Safari's Tab, where the engine does not have it already. */
export async function useSafariTab(
  context,
  engine,
) {
  if (engine === 'webkit' && process.platform !== 'darwin') await context.addInitScript(moveAsSafari)
}
