import { useEffect, type RefObject } from 'react'
import { trackScrollPadding } from '#src/ui/hooks/scrollPadding.ts'
import { PINNED_AIR_PX, stickyBottom } from '#src/ui/hooks/stickyScroll.ts'

/** The air between the bar and the bottom edge of the screen while it is held there (planDesktop.module.css). */
const BOTTOM_AIR_PX = 12

/**
 * The bottom padding as a custom property, for the bar's own controls to take back out of their
 * scroll margin (planDesktop.module.css): Chromium scrolls to uncover a focused control before it
 * says it has focus, which is too early for the lift below to help. It goes while the padding is
 * lifted: there is nothing to take back out then, and a margin taller than the control gives
 * Safari's engine a box of less than no height, which it scrolls to the middle of the screen. Tab
 * from a figure to its slider moved the page by hundreds of pixels.
 */
const BOTTOM_PADDING_VAR = '--scroll-pad-bottom'

/**
 * The bar's height while it is held to the bottom edge, under the name the toast (and the update
 * prompt) lift themselves by: the bar is drawn over the bottom of the page like the Transactions
 * selection bar, and a toast there would cover the controls it just reported on.
 */
const HELD_BAR_VAR = '--exp-selection-bar'

/** The property that says whether the browser may move the page to keep what is on screen in place. */
const ANCHOR = 'overflow-anchor'

/**
 * Turns the browser's scroll anchoring off for the page and back to what it was. Called with the
 * same answer twice it does nothing, so what the page had is only read on the way out.
 */
function anchoringSwitch(root: HTMLElement): (off: boolean) => void {
  let before: string | null = null
  return (off) => {
    if (off && before === null) {
      before = root.style.getPropertyValue(ANCHOR)
      root.style.setProperty(ANCHOR, 'none')
    } else if (!off && before !== null) {
      if (before) root.style.setProperty(ANCHOR, before)
      else root.style.removeProperty(ANCHOR)
      before = null
    }
  }
}

/** Says when focus comes into an element from outside it and when it leaves it altogether. */
function watchFocusInside(
  element: HTMLElement | null,
  onChange: (inside: boolean) => void,
): () => void {
  const enter = () => onChange(true)
  const leave = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && element?.contains(event.relatedTarget)) return
    onChange(false)
  }
  element?.addEventListener('focusin', enter)
  element?.addEventListener('focusout', leave)
  return () => {
    element?.removeEventListener('focusin', enter)
    element?.removeEventListener('focusout', leave)
  }
}

/** Whether the stylesheet has the bar stuck under the header (it does from 75rem wide). */
function isSticky(bar: HTMLElement | null): bar is HTMLElement {
  return bar !== null && getComputedStyle(bar).position === 'sticky'
}

/**
 * Keeps a control that takes focus from the keyboard out from behind the bar, wherever the bar
 * is: under the header once the page has scrolled past it, or, where it is held to the bottom
 * edge (the stylesheet says where), along the bottom while its place in the page is still below
 * the fold. The page's padding covers it at the top while the bar is mounted and stuck, and at
 * the bottom only where it can be there. A wide screen has no bottom bar of its own, so there is
 * no padding at the bottom to replace.
 *
 * Where the bar is not stuck (narrower than 75rem, where it goes by with the page) nothing
 * covers the top but the header, which the app's own padding already clears, so the top is left to it.
 *
 * While focus is inside the bar the padding is lifted. The bar's own controls sit in the strip the
 * padding keeps clear, so Safari took each Tab or Enter on one as a control hidden behind the bar
 * and scrolled the page by the bar's height to uncover it (it does not honour a negative
 * scroll-margin on the control instead). It is put back as focus leaves, before the next control
 * is scrolled to.
 *
 * The page gives up the browser's scroll anchoring for as long as the padding is lifted. Safari's
 * engine keeps its anchor a fixed distance below the padded top edge, so lifting the padding on a
 * click in a lever scrolled the page by what was lifted (the bar's height and its air) behind a
 * bar that stayed where it was. Anchoring goes before the padding does and comes back after it,
 * so the padding never changes with anchoring on. The rest of the time it is the browser's, which
 * is what keeps the place in the page when the window is resized.
 */
export function useBarScrollPadding(bar: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let stopTop: (() => void) | null = null
    let focusInside = false
    const syncTop = () => {
      const sticky = isSticky(bar.current) && !focusInside
      if (sticky && stopTop === null) {
        stopTop = trackScrollPadding({
          top: () => (bar.current ? stickyBottom(bar.current) : 0) + PINNED_AIR_PX,
          watch: () => [bar.current],
        })
      } else if (!sticky && stopTop !== null) {
        stopTop()
        stopTop = null
      }
    }
    const root = document.documentElement
    const before = root.style.scrollPaddingBottom
    const anchoringOff = anchoringSwitch(root)
    const apply = () => {
      const lifted = focusInside && isSticky(bar.current)
      if (lifted) anchoringOff(true)
      syncTop()
      const el = bar.current
      const heldHeight = el !== null && getComputedStyle(el).bottom !== 'auto' ? el.offsetHeight : null
      const held = heldHeight !== null ? `${heldHeight + BOTTOM_AIR_PX + PINNED_AIR_PX}px` : null
      root.style.scrollPaddingBottom = held !== null && !focusInside ? held : before
      if (held !== null && !focusInside) root.style.setProperty(BOTTOM_PADDING_VAR, held)
      else root.style.removeProperty(BOTTOM_PADDING_VAR)
      if (held !== null) root.style.setProperty(HELD_BAR_VAR, `${heldHeight}px`)
      else root.style.removeProperty(HELD_BAR_VAR)
      if (!lifted) anchoringOff(false)
    }
    apply()
    const stopFocus = watchFocusInside(bar.current, (inside) => {
      focusInside = inside
      apply()
    })
    window.addEventListener('resize', apply)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(apply) : null
    if (bar.current) observer?.observe(bar.current)
    return () => {
      stopTop?.()
      stopFocus()
      window.removeEventListener('resize', apply)
      observer?.disconnect()
      root.style.scrollPaddingBottom = before
      root.style.removeProperty(BOTTOM_PADDING_VAR)
      root.style.removeProperty(HELD_BAR_VAR)
      anchoringOff(false)
    }
  }, [bar])
}
