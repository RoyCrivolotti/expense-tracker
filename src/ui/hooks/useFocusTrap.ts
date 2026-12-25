import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useHoldUpdateReload } from './updateReloadHold'

/** What the keyboard can reach: the trap cycles through it, and a card that goes hands its focus on to the next of it. */
export const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusableWithin(root: HTMLElement): HTMLElement[] {
  // querySelectorAll matches elements inside a `[hidden]` subtree too (the attribute
  // only affects rendering, not the DOM tree) — exclude those, or a trap containing a
  // mounted-but-hidden sibling (e.g. a form kept alive to preserve its state while
  // another is shown) sends initial focus, and Tab-cycles, into unreachable fields.
  // The same goes for a roving group's other members (tabindex -1): `button:not([disabled])`
  // matches them, but Tab skips them, so as the last match one would never be where focus
  // is and the wrap would never fire, letting focus out of the dialog.
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && el.closest('[hidden]') === null,
  )
}

/** The trap of the dialog opened over all others (`overAll`), which then stand down. */
let onTop: RefObject<HTMLElement | null> | null = null

const isUnderAnother = (ref: RefObject<HTMLElement | null>): boolean => onTop !== null && onTop !== ref

/** Every trap that is mounted, in the order they opened, and whether each is paused. */
interface LiveTrap {
  paused: boolean
}
const live: LiveTrap[] = []

/**
 * A trap opened after this one, and not paused, holds the keys: a pop-up over a sheet traps focus too, and two traps
 * each pulling focus back into their own box fight on every Tab. A sheet whose pop-ups pause it (`usePopoverTrapPause`)
 * never gets here; one that forgets still lets its pop-up have the keyboard, and its Escape close only the pop-up.
 */
const isBelowAnother = (trap: LiveTrap): boolean => live.slice(live.indexOf(trap) + 1).some((later) => !later.paused)

/**
 * Takes the keyboard for the dialog in `ref`, whatever else is open and has not been told: its owner is not the one that
 * opened the sheets under it, so it cannot pause their traps.
 */
export function useTrapOverAll(
  ref: RefObject<HTMLElement | null>,
  overAll: boolean,
): void {
  useLayoutEffect(() => {
    if (!overAll) return
    onTop = ref
    return () => {
      onTop = null
    }
  }, [ref, overAll])
}

/** Tab and Shift+Tab inside the trap: wraps at its ends, and brings focus back if the browser takes it out. */
function keepTabInside(
  event: KeyboardEvent,
  container: HTMLElement,
): void {
  const focusables = focusableWithin(container)
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (!first || !last) {
    event.preventDefault()
    container.focus()
    return
  }
  const active = document.activeElement
  if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  } else {
    // The browser moves focus by its own rules, which need not reach the ends listed here: WebKit passes over buttons
    // by default, so a Tab from the last field leaves the sheet, and a Shift+Tab from the heading the sheet opens on
    // goes behind it. Wherever focus has gone, if it is no longer inside, it comes back to the other end.
    const back = event.shiftKey ? last : first
    setTimeout(() => {
      if (container.isConnected && !container.contains(document.activeElement)) back.focus()
    }, 0)
  }
}

/**
 * Modal focus trap: initial focus, restore on unmount, Escape, Tab cycle.
 *
 * `paused` stands this trap down (no Tab cycling, no Escape) without unmounting it —
 * for when a nested dialog (e.g. a `ConfirmSheet`) renders inside this container and
 * owns its own trap. Without this, both traps' document-level keydown listeners fire
 * on every Tab press; this trap's "whole container" focusable list includes the nested
 * dialog's buttons too, so Tab can wrap focus out to controls behind the nested dialog.
 *
 * `holdsReload` is false only for a dialog with nothing in it to lose (see `updateReloadHold`).
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  onEscape: () => void,
  paused = false,
  holdsReload = true,
): void {
  // Captured during render, before this trap's own DOM commits. An effect would run
  // after the browser has already applied any `autoFocus` inside the trap (a sheet's
  // name field, say), capturing that instead of the real trigger. The
  // lazy initializer runs exactly once, at mount, before anything here can steal focus.
  const [previouslyFocused] = useState(() => document.activeElement as HTMLElement | null)
  // Every sheet and popover that can hold typing traps focus, so a trap is the one place that marks "something is open":
  // an app update waits for the last one to unmount. It holds through `paused`, which only means a dialog is stacked above.
  useHoldUpdateReload(holdsReload)

  const trap = useRef<LiveTrap>({ paused })
  useLayoutEffect(() => {
    const mine = trap.current
    live.push(mine)
    return () => {
      live.splice(live.indexOf(mine), 1)
    }
  }, [])
  useLayoutEffect(() => {
    trap.current.paused = paused
  }, [paused])

  useEffect(() => {
    const container = ref.current
    const focusables = container ? focusableWithin(container) : []
    ;(focusables[0] ?? container)?.focus()
    return () => {
      // A sheet stays mounted for a moment after it closes, so focus may have moved on in
      // that time (a confirm handing over to a sheet with a field in it). Take it back
      // only if nothing else has claimed it, or the newcomer loses its keyboard.
      const active = document.activeElement
      if (active && active !== document.body && !container?.contains(active)) return
      previouslyFocused?.focus?.()
    }
  }, [ref, previouslyFocused])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (paused || isUnderAnother(ref) || isBelowAnother(trap.current)) return
      if (event.key === 'Escape') {
        onEscape()
        return
      }
      if (event.key !== 'Tab') return
      const container = ref.current
      if (container) keepTabInside(event, container)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [ref, onEscape, paused])
}
