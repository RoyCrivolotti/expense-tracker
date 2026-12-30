import { useRef, type MouseEvent } from 'react'
import { endDoubleTap } from './doubleTap'

/**
 * A press on a row or on its Review pill, which opens the form. The form comes up under the finger, and low on the
 * screen that is its save button, so the press ends a double tap.
 */
export function useRowOpen(onOpen: () => void) {
  const tap = useRef<HTMLButtonElement>(null)
  const open = (e: MouseEvent) => {
    endDoubleTap(e)
    onOpen()
  }
  // The Review pill is not a stop of its own, so a press on it is the row's press: the focus goes to the row's
  // button, which is where it comes back to when the form closes.
  const fromPill = (e: MouseEvent) => {
    tap.current?.focus({ preventScroll: true })
    open(e)
  }
  return { tap, open, fromPill }
}
