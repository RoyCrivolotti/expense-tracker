import { useCallback, useEffect, useRef, useState } from 'react'
import type { Provider } from './signInWords'

/** Long enough for the page to have gone, when the person did agree to leave. */
const STAYED_MS = 1000

/**
 * A button stays pressed until the provider's page has replaced this one. It is let go where the page stays after all: a
 * browser that brings it back from its cache when the person goes back brings it with the button still pressed, and one
 * that asks before unsaved edits are lost (`LeaveGuardProvider`) may be told to stay, which nothing else reports.
 */
export function usePressed(): [Provider | null, (provider: Provider | null) => void] {
  const [pressed, setPressed] = useState<Provider | null>(null)
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setPressed(null)
    }
    let stayed: ReturnType<typeof setTimeout> | undefined
    const asked = (event: BeforeUnloadEvent) => {
      if (event.defaultPrevented) stayed = setTimeout(() => setPressed(null), STAYED_MS)
    }
    window.addEventListener('pageshow', shown)
    window.addEventListener('beforeunload', asked)
    return () => {
      clearTimeout(stayed)
      window.removeEventListener('pageshow', shown)
      window.removeEventListener('beforeunload', asked)
    }
  }, [])
  return [pressed, setPressed]
}

/**
 * "Try again" goes when there are ways after all. Whoever pressed it and is still there is put on the first of them, and
 * not at the top of the page.
 */
export function useFocusAfterTryAgain() {
  const triedRef = useRef(false)
  const tried = useCallback(() => {
    triedRef.current = true
  }, [])
  const takeFocus = useCallback((buttons: HTMLElement | null) => {
    if (buttons === null || !triedRef.current) return
    triedRef.current = false
    if (document.activeElement === document.body) buttons.querySelector('button')?.focus()
  }, [])
  return { tried, takeFocus }
}
