import { useState } from 'react'

/** How long the mark waits before it starts to fade in, so a start that is over by then shows nothing. */
export const LOADING_HOLD_MS = 120

let firstShownAt: number | null = null

/**
 * The delay, in ms, for this loading screen's fade. A cold start shows two loading screens in
 * turn, one while access is checked and one while the data loads, and they are different
 * elements. They share one timeline from the first one's mount: the second takes up the fade
 * where the first left it, so it neither blinks out and restarts (a slow access check) nor
 * skips the hold and pops in (a fast one). The delay is negative once the hold has passed, and
 * a fade already over leaves the mark simply there.
 */
export function useLoadingScreenDelay(): number {
  const [delay] = useState(() => {
    const now = performance.now()
    firstShownAt ??= now
    return Math.round(LOADING_HOLD_MS - (now - firstShownAt))
  })
  return delay
}

/** Tests only: lets the next loading screen be the first one again. */
export function resetLoadingScreenFadeForTests(): void {
  firstShownAt = null
}
