import { createContext, useEffect } from 'react'
import { useToast } from '../hooks/useToast'
import { goSignIn } from './signInAddress'

/**
 * True while the app is open on a saved copy because the sign-in has ended, and not because the network failed: the
 * notice below is then the one thing said about it, and the banner that blames the server stays away.
 */
export const SignInEndedContext = createContext(false)

export const SIGN_IN_ENDED = 'Your sign-in has ended.\nShowing saved data.'
export const SIGN_IN_AGAIN = 'Sign in again'

const HELD_AS = 'sign-in-ended'

/**
 * How much the foot of a page grows while the notice is up (`AppShell.module.css`), so that it covers no last row, and
 * how far the update prompt sits above it.
 */
const ROOM = '--exp-held-notice'
const ROOM_FOR_IT = '4rem'

/**
 * Asks the network for the page the person is on, which Access answers with its sign-in page and then sends back here
 * (`goSignIn`). Nothing goes there by itself: a Wi-Fi that wants a sign-in of its own can look the same, and its page
 * may not load.
 */
function signInAgain(): void {
  goSignIn()
}

/**
 * Says that the sign-in has ended, for as long as `ended` holds, with the button that signs in again. It is the app's
 * own floating toast, held up (`heldAs`) rather than timed, so it sits above the tab bar on every tab.
 */
export function useSignInEndedNotice(ended: boolean): void {
  const { showToast, dismissToast } = useToast()
  useEffect(() => {
    if (!ended) return
    const root = document.documentElement
    showToast(
      SIGN_IN_ENDED,
      'info',
      { label: SIGN_IN_AGAIN, onAction: signInAgain },
      { heldAs: HELD_AS, underSheets: true },
    )
    root.style.setProperty(ROOM, ROOM_FOR_IT)
    return () => {
      dismissToast?.(HELD_AS)
      root.style.removeProperty(ROOM)
    }
  }, [ended, showToast, dismissToast])
}
