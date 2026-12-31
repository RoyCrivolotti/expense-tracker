import { createContext, createElement, useEffect } from 'react'
import type { NOT_SAVED, STILL_UNSURE } from '#src/data/apiClient.ts'
import { LockIcon } from './LockIcon'
import { useToast } from '../hooks/useToast'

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
export const HELD_NOTICE_ROOM = '--exp-held-notice' as const
/** On the page while the notice is over an open sheet, which then leaves it the same room at its foot (`Modal.module.css`). */
export const NOTICE_OVER_SHEETS = 'data-notice-over-sheets'

/**
 * Says that the sign-in has ended, for as long as `said` is there, with the button that signs in again. It is the app's
 * own floating toast, held up (`heldAs`) rather than timed, so it sits above the tab bar on every tab. That the app shows
 * a saved copy waits out of sight while a sheet is open; that a change was not saved is about what is open, and is said
 * over it. Nothing signs in by itself: a Wi-Fi that wants a sign-in of its own can look the same as a session that ended.
 */
export function useSignInNotice(
  said: typeof SIGN_IN_ENDED | typeof NOT_SAVED | typeof STILL_UNSURE | null,
  signInAgain: () => void,
): void {
  const { showToast, dismissToast } = useToast()
  useEffect(() => {
    if (said === null) return
    showToast(
      said,
      'warning',
      { label: SIGN_IN_AGAIN, onAction: signInAgain },
      { heldAs: HELD_AS, underSheets: said === SIGN_IN_ENDED, icon: createElement(LockIcon), roomAs: HELD_NOTICE_ROOM },
    )
    const page = document.documentElement
    page.toggleAttribute(NOTICE_OVER_SHEETS, said !== SIGN_IN_ENDED)
    return () => {
      page.removeAttribute(NOTICE_OVER_SHEETS)
      dismissToast?.(HELD_AS)
    }
  }, [said, signInAgain, showToast, dismissToast])
}
