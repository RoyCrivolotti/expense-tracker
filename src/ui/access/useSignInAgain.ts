import { useCallback, useEffect, useState } from 'react'
import type { AccessStatusResponse } from '#src/data/accessApi.ts'
import { onSaveTaken, onSaveUnsigned, type NOT_SAVED, type STILL_UNSURE } from '#src/data/apiClient.ts'
import { isAnythingOpen } from '../hooks/updateReloadHold'
import { KEYBOARD_OPEN_ATTR } from '../hooks/useKeyboardOpen'
import { useAskWhenSignedInAgain } from './askWhen'
import type { AskedSheet } from './SignInAgain'
import { goSignIn } from './signInAddress'
import { signInAgainSheet } from './signInAgainChunk'
import { SIGN_IN_ENDED, useSignInNotice } from './signInEnded'
import type { SignInProblem } from './signInWords'

/** A phone's keyboard covers the foot of the window, where the notice comes, and a save can be sent from it. */
function putKeyboardAway(): void {
  if (!document.documentElement.hasAttribute(KEYBOARD_OPEN_ATTR)) return
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

/**
 * A change was refused because the session had run out. The app stays as it is, with whatever is typed in it, until the
 * server has spoken of the person again (`access` is then another answer) or has taken a change. What there is to say of
 * the change, or null.
 */
function useUnsaved(access: AccessStatusResponse | null) {
  const [refused, setRefused] = useState<{
    on: AccessStatusResponse | null
    said: typeof NOT_SAVED | typeof STILL_UNSURE
  } | null>(null)
  useEffect(() => {
    const stops = [
      onSaveUnsigned((said) => {
        putKeyboardAway()
        setRefused({ on: access, said })
      }),
      onSaveTaken(() => setRefused(null)),
    ]
    return () => stops.forEach((stop) => stop())
  }, [access])
  return access !== null && refused?.on === access ? refused.said : null
}

/**
 * The way back in once a session has run out: the notice that says so, or that a change was not saved, and what its button
 * does. Cloudflare Access signs in by a navigation. The app's own sign-in (`own`) does in a sheet over the app, returned
 * here, which also opens by itself on what went wrong with a sign-in that came back while the copy was there to show.
 */
export function useSignInAgain({
  access,
  onCopy,
  ended,
  own,
  problem,
  problemSeen,
  ask,
}: {
  access: AccessStatusResponse | null
  /** The app is open on a saved copy. */
  onCopy: boolean
  /** It is there because the sign-in ended, and there is a network to sign in over. */
  ended: boolean
  own: boolean
  problem: SignInProblem | null
  problemSeen: () => void
  ask: () => void
}): AskedSheet {
  const said = useUnsaved(access)
  const unsaved = said !== null
  const [asked, setAsked] = useState<AskedSheet['asked']>(null)
  // It stays through a network that goes, which it says itself, and goes once there is nothing to sign in for.
  if (asked !== null && !onCopy && !unsaved) setAsked(null)
  const ownEnded = ended && own
  if (ownEnded && problem !== null && asked === null) setAsked({ formOpen: false, onCopy: true })

  const signInAgain = useCallback(() => {
    if (!own && !unsaved) {
      goSignIn()
      return
    }
    setAsked({ formOpen: isAnythingOpen(), onCopy: !unsaved })
  }, [own, unsaved])
  const close = useCallback(() => {
    setAsked(null)
    problemSeen()
  }, [problemSeen])

  const waiting = ownEnded || unsaved
  useEffect(() => {
    if (waiting) signInAgainSheet.prefetch()
  }, [waiting])
  useAskWhenSignedInAgain(waiting, ask)
  const notSaved = asked === null ? said : null
  useSignInNotice(ended ? SIGN_IN_ENDED : notSaved, signInAgain)

  return { asked, problem, close }
}
