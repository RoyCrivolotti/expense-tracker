import { useCallback, useEffect, useState } from 'react'
import { motionEnabled } from './motion'
import { useOpeningCoverUp } from './openingCover'

/** A trial. Set it to false and the mark is simply there when the app opens. */
export const OPENING_ANIMATION: boolean = true

let played = false

/**
 * `opening` is true for the first shell a page load mounts, until `endOpening` is called, and
 * false for every shell after it. So the mark moves when the app opens and stays still when the
 * shell is drawn again. While the opening screen covers the app the opening waits, and it starts
 * as the screen fades, so it is seen whole.
 *
 * The caller ends it when the animation does. An element that is hidden and shown again starts
 * its CSS animation afresh, and one of the two marks is always hidden, so the classes must not
 * outlive the opening: turning a phone on its side would play it again.
 */
export function useOpeningAnimation(): { opening: boolean; endOpening: () => void } {
  const [phase, setPhase] = useState<'waiting' | 'playing' | 'over'>(() =>
    OPENING_ANIMATION && !played && motionEnabled() ? 'waiting' : 'over',
  )
  const coverUp = useOpeningCoverUp()
  // Following the cover while rendering, the documented way to follow a value without an extra commit.
  if (phase === 'waiting' && !coverUp) setPhase('playing')
  useEffect(() => {
    played = true
  }, [])
  const endOpening = useCallback(() => setPhase('over'), [])
  return { opening: phase === 'playing', endOpening }
}

/** Tests only: lets the next shell be the first one again. */
export function resetOpeningAnimationForTests(): void {
  played = false
}
