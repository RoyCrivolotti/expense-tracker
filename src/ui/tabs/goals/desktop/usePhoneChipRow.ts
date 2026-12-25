import { useLayoutEffect, type RefObject } from 'react'

/** Which ends of a sideways row have chips past them: what the row fades, so a cut-off chip reads as more to scroll to. */
export function rowEnds(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): 'start' | 'end' | 'both' | null {
  const before = scrollLeft > 1
  const after = scrollLeft + clientWidth < scrollWidth - 1
  return before && after ? 'both' : before ? 'start' : after ? 'end' : null
}

/** Scrolls the row to the open scenario's chip where it is out of view, and only the row, not the page. */
function bringOpenChip(row: HTMLElement) {
  const chip = row.querySelector<HTMLElement>('[aria-selected="true"]')?.parentElement
  if (!chip) return
  const left = chip.offsetLeft
  if (left < row.scrollLeft || left + chip.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left
}

function markEnds(row: HTMLElement) {
  const ends = rowEnds(row.scrollLeft, row.clientWidth, row.scrollWidth)
  if (ends) row.dataset.more = ends
  else delete row.dataset.more
}

/**
 * A phone's row of chips scrolls sideways: the open scenario's chip is brought into it, without moving the page, and the
 * row says which of its ends have more chips past them, as it scrolls and as the screen turns.
 */
export function usePhoneChipRow(
  group: RefObject<HTMLDivElement | null>,
  on: boolean,
  activeId: number | null,
  count: number,
) {
  useLayoutEffect(() => {
    const row = group.current
    if (!on || !row) return
    bringOpenChip(row)
    const mark = () => markEnds(row)
    mark()
    row.addEventListener('scroll', mark, { passive: true })
    window.addEventListener('resize', mark)
    return () => {
      row.removeEventListener('scroll', mark)
      window.removeEventListener('resize', mark)
    }
  }, [group, on, activeId, count])
}
