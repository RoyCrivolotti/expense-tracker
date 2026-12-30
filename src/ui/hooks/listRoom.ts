import { NOTICE_OVER_SHEETS } from '../access/signInEnded'

/** Room kept between the foot of a list that opens under a field and what it has to end above. */
export const LIST_GAP_PX = 8

/** How many suggestions have to be in sight before the sheet is left where it is. */
export const ROWS_IN_SIGHT = 3

/** The notice held over the foot of an open sheet, such as "Not saved", while there is one. */
export function noticeOver(): Element | null {
  return document.documentElement.hasAttribute(NOTICE_OVER_SHEETS) ? document.querySelector('[data-held-notice]') : null
}

/**
 * The bar of buttons pinned to the foot of the sheet (`usePinnedFoot`), unless it has stepped aside for a phone
 * keyboard. Its `pointer-events` say so at once, while it still fades.
 */
function pinnedBar(list: HTMLElement): Element | null {
  const bar = list.closest('form')?.querySelector('[data-pinned-foot]')
  return bar && getComputedStyle(bar).pointerEvents !== 'none' ? bar : null
}

/** The height of the first `count` rows, some of which a long name can make taller, and the list's edge above them. */
export function heightOfRows(
  list: HTMLElement,
  count: number,
): number {
  const last = list.children[Math.min(count, list.children.length) - 1]
  return last ? last.getBoundingClientRect().bottom + list.scrollTop - list.getBoundingClientRect().top : 0
}

/** The height between the top of the list and what it must not go behind: the sheet's foot, its buttons, a notice. */
export function roomForList(
  list: HTMLElement,
  scroller: HTMLElement,
): number {
  const over = [noticeOver(), pinnedBar(list)].flatMap((el) => (el ? [el.getBoundingClientRect().top] : []))
  const foot = Math.min(scroller.getBoundingClientRect().bottom, ...over)
  return foot - LIST_GAP_PX - list.getBoundingClientRect().top
}

/** Whether fewer than `ROWS_IN_SIGHT` rows would fit under the field with the sheet scrolled to `top`. */
export function tooFewRowsAt(
  top: number,
  list: HTMLElement,
  scroller: HTMLElement,
): boolean {
  return roomForList(list, scroller) + top - scroller.scrollTop < heightOfRows(list, ROWS_IN_SIGHT)
}
