import { useLayoutEffect, type RefObject } from 'react'

/** The header's width, in the page's text size, at or under which its one row tightens (the "narrow header" rules). */
export const TIGHT_REM = 17

/** Whether a header whose content is `width` px wide has to tighten, where the page's text is `rootPx` px. */
export function isTight(
  width: number,
  rootPx: number,
): boolean {
  return rootPx > 0 && width <= TIGHT_REM * rootPx
}

/**
 * Writes the header's room on it, read in the page's text size as it is now, and only when it changed: a write each
 * time the header was measured is a change to the page, which is the kind of thing WebKit's scroll anchoring answers.
 */
function markRoom(header: HTMLElement): void {
  const style = getComputedStyle(header)
  const width = header.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize)
  const room = isTight(width, rootPx) ? 'tight' : 'full'
  if (header.getAttribute('data-header-room') !== room) header.setAttribute('data-header-room', room)
}

/**
 * Marks the app header `data-header-room="tight"` when its one row has to hold the menu, the name, refresh and the
 * month in 17rem or less: on a phone with large text, however the text was made larger. A media query counts rem at
 * the browser's own text size and misses a larger root font. A container query would measure it, but a size container
 * on the sticky header made WebKit jump the Goals page when a field in the bar stuck under it took focus, so the
 * header is measured here instead, again whenever its size changes (its height follows the text size too). The Goals
 * levers bar cannot go by a width: its figures have any length, so it reads what they need (useLeverRoom).
 */
export function useHeaderRoom(header: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = header.current
    if (!element) return
    const mark = () => markRoom(element)
    mark()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(mark) : null
    observer?.observe(element)
    return () => observer?.disconnect()
  }, [header])
}
