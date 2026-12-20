import { useEffect, useState, type RefObject } from 'react'

/** What the window still does after a keyboard starts to go: it changes size once or twice within this. */
const STILL_MS = 400

/** Less of the window than this is missing for a reason other than a keyboard. */
const KEYBOARD_PX = 100

/**
 * False while the sheet comes in, and for a moment after the part of the window that can be seen has changed size, as it
 * does when the keyboard of the form under it goes: the buttons are then still on their way to where they stay.
 */
export function useStandsStill(inSheet: RefObject<HTMLElement | null>): boolean {
  const [still, setStill] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
      clearTimeout(timer)
      setStill(false)
      timer = setTimeout(() => setStill(true), STILL_MS)
    }
    const seen = window.visualViewport
    if (seen && seen.height < window.innerHeight - KEYBOARD_PX) wait()
    let active = true
    const sheet = inSheet.current?.closest('[role="dialog"], [role="alertdialog"]')
    // Not there in every browser, whatever its type says.
    const arriving = (sheet as Partial<Element> | null)?.getAnimations?.() ?? []
    void Promise.allSettled(arriving.map((each) => each.finished)).then(() => {
      if (active && timer === undefined) setStill(true)
    })
    seen?.addEventListener('resize', wait)
    return () => {
      active = false
      clearTimeout(timer)
      seen?.removeEventListener('resize', wait)
    }
  }, [inSheet])
  return still
}
