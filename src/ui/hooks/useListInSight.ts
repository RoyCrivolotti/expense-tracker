import { useLayoutEffect, type RefObject } from 'react'
import { NOTICE_OVER_SHEETS } from '../access/signInEnded'
import { heightOfRows, noticeOver, roomForList, tooFewRowsAt } from './listRoom'
import { motionEnabled } from './motion'
import { captionAtTop } from './useFieldReveal'
import { KEYBOARD_OPEN_ATTR } from './useKeyboardOpen'

const SLIDE_ENDS = ['animationend', 'transitionend'] as const

/**
 * Keeps a list that opens under a field inside what its sheet shows, which with a phone keyboard up can be less than the
 * list is tall. The list is made no taller than the room under the field, so it scrolls by itself and no row is behind
 * the keyboard, or behind the buttons or a notice held over the sheet's foot. Where that room holds fewer than
 * `ROWS_IN_SIGHT` rows (a short phone, large text), the sheet first scrolls until the field's caption is at its top;
 * `useFieldReveal` aims there too while such a list is open, so the two agree while the keyboard is still coming up.
 * The row highlighted by the arrow keys is kept in sight inside the list.
 */
export function useListInSight(
  listRef: RefObject<HTMLElement | null>,
  { rows, highlight }: { rows: number; highlight: number },
): void {
  useLayoutEffect(() => {
    const list = listRef.current
    const input = list?.parentElement?.querySelector('input')
    const scroller = list?.closest<HTMLElement>('[role="dialog"]')
    if (!list || !input || !scroller) return

    const fit = () => {
      list.style.maxHeight = `min(14rem, ${Math.max(roomForList(list, scroller), heightOfRows(list, 1))}px)`
    }
    const place = () => {
      const top = captionAtTop(input, scroller)
      if (tooFewRowsAt(scroller.scrollTop, list, scroller) && top > scroller.scrollTop)
        scroller.scrollTo({ top, behavior: motionEnabled() ? 'smooth' : 'auto' })
      fit()
    }
    place()
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    resized?.observe(scroller)
    scroller.addEventListener('scroll', fit, { passive: true })
    // A notice that comes, goes or changes height says so on the page, as the keyboard does; one that slides is in its
    // place when that ends.
    const noticed = new MutationObserver(place)
    noticed.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', NOTICE_OVER_SHEETS, KEYBOARD_OPEN_ATTR],
    })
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
  }, [listRef, rows])

  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.children[highlight]
    if (!list || !(row instanceof HTMLElement)) return
    const below = row.offsetTop + row.offsetHeight - list.clientHeight
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (below > list.scrollTop) list.scrollTop = below
  }, [listRef, highlight])
}
