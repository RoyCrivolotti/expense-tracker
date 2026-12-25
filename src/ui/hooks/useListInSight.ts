import { useLayoutEffect, type RefObject } from 'react'
import { NOTICE_OVER_SHEETS } from '../access/signInEnded'
import { motionEnabled } from './motion'
import { captionAtTop } from './useFieldReveal'

/** Room kept between the foot of the list and the edge of the sheet. */
export const LIST_GAP_PX = 8

/** How many suggestions have to be in sight before the sheet is left where it is. */
export const ROWS_IN_SIGHT = 3

const SLIDE_ENDS = ['animationend', 'transitionend'] as const

/** The notice held over the foot of an open sheet, such as "Not saved", while there is one. */
function noticeOver(): Element | null {
  return document.documentElement.hasAttribute(NOTICE_OVER_SHEETS) ? document.querySelector('[data-held-notice]') : null
}

/**
 * Keeps a list that opens under a field inside what its sheet shows, which with a phone keyboard up can be less than the
 * list is tall. The list is made no taller than the room under the field, so it scrolls by itself and no row is behind
 * the keyboard, or behind a notice held over the sheet's foot. Where that room holds fewer than `ROWS_IN_SIGHT` rows (a short phone, large text), the sheet first
 * scrolls until the field's caption is at its top, which `useFieldReveal` does not do while the amount above fits too.
 * The row highlighted by the arrow keys is kept in sight inside the list.
 */
export function useListInSight(
  listRef: RefObject<HTMLElement | null>,
  { rows, highlight, enabled }: { rows: number; highlight: number; enabled: boolean },
): void {
  useLayoutEffect(() => {
    const list = listRef.current
    const input = list?.parentElement?.querySelector('input')
    const scroller = list?.closest<HTMLElement>('[role="dialog"]')
    if (!enabled || !list || !input || !scroller) return

    /** The height of the first `count` rows, some of which a long name can make taller, and the list's edge above them. */
    const heightOf = (count: number) => {
      const last = list.children[count - 1]
      return last ? last.getBoundingClientRect().bottom + list.scrollTop - list.getBoundingClientRect().top : 0
    }
    const room = () => {
      const foot = scroller.getBoundingClientRect().bottom
      const notice = noticeOver()?.getBoundingClientRect().top ?? foot
      return Math.min(foot, notice) - LIST_GAP_PX - list.getBoundingClientRect().top
    }
    const fit = () => {
      list.style.maxHeight = `min(14rem, ${Math.max(room(), heightOf(1))}px)`
    }
    const place = () => {
      const top = captionAtTop(input, scroller)
      if (room() < heightOf(Math.min(rows, ROWS_IN_SIGHT)) && top > scroller.scrollTop)
        scroller.scrollTo({ top, behavior: motionEnabled() ? 'smooth' : 'auto' })
      fit()
    }
    place()
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    resized?.observe(scroller)
    scroller.addEventListener('scroll', fit, { passive: true })
    // A notice that comes, goes or changes height says so on the page; one that slides is in its place when that ends.
    const noticed = new MutationObserver(place)
    noticed.observe(document.documentElement, { attributes: true, attributeFilter: ['style', NOTICE_OVER_SHEETS] })
    const settled = ({ target }: Event) => {
      const notice = noticeOver()
      if (notice && target instanceof Node && target.contains(notice)) place()
    }
    for (const end of SLIDE_ENDS) document.addEventListener(end, settled)
    return () => {
      resized?.disconnect()
      scroller.removeEventListener('scroll', fit)
      noticed.disconnect()
      for (const end of SLIDE_ENDS) document.removeEventListener(end, settled)
    }
  }, [listRef, rows, enabled])

  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.children[highlight]
    if (!enabled || !list || !(row instanceof HTMLElement)) return
    const below = row.offsetTop + row.offsetHeight - list.clientHeight
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (below > list.scrollTop) list.scrollTop = below
  }, [listRef, highlight, enabled])
}
