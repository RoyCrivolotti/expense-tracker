import { useCallback, useEffect, useState } from 'react'
import { isAnythingOpen } from '../hooks/updateReloadHold'
import { useAskWhenSignedInAgain } from './askWhen'
import type { AskedSheet } from './SignInAgain'
import { goSignIn } from './signInAddress'
import { signInAgainSheet } from './signInAgainChunk'
import { SIGN_IN_ENDED, useSignInNotice } from './signInEnded'
import type { SignInProblem } from './signInWords'

/**
 * The way back in once a session has run out: the notice that says so, and what its button does. Cloudflare Access signs in by a navigation. The app's own sign-in (`own`) does in a sheet over the app, returned
 * here, which also opens by itself on what went wrong with a sign-in that came back while the copy was there to show.
 */
export function useSignInAgain({
  onCopy,
  ended,
  own,
  problem,
  problemSeen,
  ask,
}: {
  /** The app is open on a saved copy. */
  onCopy: boolean
  /** It is there because the sign-in ended, and there is a network to sign in over. */
  ended: boolean
  own: boolean
  problem: SignInProblem | null
  problemSeen: () => void
  ask: () => void
}): AskedSheet {
  const [asked, setAsked] = useState<{ formOpen: boolean } | null>(null)
  // It stays through a network that goes, which it says itself, and goes once there is nothing to sign in for.
  if (asked !== null && !onCopy) setAsked(null)
  const ownEnded = ended && own
  if (ownEnded && problem !== null && asked === null) setAsked({ formOpen: false })

  const signInAgain = useCallback(() => {
    if (!own) {
      goSignIn()
      return
    }
    setAsked({ formOpen: isAnythingOpen() })
  }, [own])
  const close = useCallback(() => {
    setAsked(null)
    problemSeen()
  }, [problemSeen])

  useEffect(() => {
    if (ownEnded) signInAgainSheet.prefetch()
  }, [ownEnded])
  useAskWhenSignedInAgain(ownEnded, ask)
  useSignInNotice(ended ? SIGN_IN_ENDED : null, signInAgain)

  return { asked, problem, close }
}
