/** When the gate asks the server again who is signed in, with nothing pressed. */
import { useEffect, type RefObject } from 'react'
import { accountHere, isAccountHere, lastSignedIn, signInLeft } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'

/**
 * While the server has not said who the person is, asks it once more when the browser reports the connection back, so
 * that an app opened with no network learns what it would at a launch (the person, or that their sign-in has ended)
 * without a refresh. It is the browser's event and not a timer: nothing is asked while nothing changes. On a computer it
 * also comes when the machine wakes with nobody there, so the question is no use unless somebody has just used the app.
 */
export function useAskWhenBackOnline(
  waiting: boolean,
  ask: () => void,
): void {
  useEffect(() => {
    if (!waiting) return
    window.addEventListener('online', ask)
    return () => window.removeEventListener('online', ask)
  }, [waiting, ask])
}

/**
 * Every tab of a browser shares one session on a host of the app's own sign-in, so a tab can be left open on `account`
 * after another has signed someone else in or ended the session. It asks the server when it is told of that, or is
 * looked at again after it, since a tab asleep is told nothing. That the session was ended is already known, so there it
 * closes first. At the old address no tab is told, and nothing is asked.
 */
export function useAskWhenAccountChanges(
  account: string | null,
  ask: () => void,
  close: () => void,
): void {
  useEffect(() => {
    if (account === null) return
    const check = () => {
      if (isAccountHere(account)) return
      if (accountHere() === '') close()
      else ask()
    }
    window.addEventListener('storage', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('storage', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [account, ask, close])
}

/**
 * On the sign-in screen, another tab may sign someone in: this one then asks who it is, as it does when it is looked at
 * again, since a tab asleep is told nothing.
 */
export function useAskWhenSignedInElsewhere(
  onSignInScreen: boolean,
  ask: () => void,
): void {
  useEffect(() => {
    if (!onSignInScreen) return
    const check = () => {
      if (accountHere()) ask()
    }
    window.addEventListener('storage', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('storage', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [onSignInScreen, ask])
}

/**
 * Asks the server once more when someone has signed in from another tab, while this one waits for that. For the same
 * person the note of who is signed in does not change (`useAskWhenAccountChanges`), so a word of its own says it, read
 * again when the tab is looked at, since a tab asleep is told nothing.
 */
export function useAskWhenSignedInAgain(
  waiting: boolean,
  ask: () => void,
): void {
  useEffect(() => {
    if (!waiting) return
    let known = lastSignedIn()
    const check = () => {
      const last = lastSignedIn()
      if (last === known) return
      known = last
      ask()
    }
    window.addEventListener('storage', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('storage', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [waiting, ask])
}

/**
 * While a sign-in is left unfinished in this browser, no copy opens and an open app sends nothing, and the tab that began
 * it may be gone. So the server is asked as soon as its word settles that, and again for as long as it has not come.
 * `aside`: it has named someone already, too soon to go by, which is also asked again once the other tab has finished.
 * `unasked` is set with each, so that the answer can tell that the person did not ask.
 */
export function useAskWhenSignInLeft(
  aside: boolean,
  ask: () => void,
  unasked: RefObject<boolean>,
): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const askBehind = () => {
      unasked.current = true
      ask()
    }
    const askUntilSettled = () => {
      if (signInLeft() === null) return
      if (navigator.onLine) askBehind()
      timer = setTimeout(askUntilSettled, SIGN_IN_ANSWER_MS)
    }
    const check = () => {
      clearTimeout(timer)
      const left = signInLeft()
      if (left !== null) timer = setTimeout(askUntilSettled, left)
      else if (aside) askBehind()
    }
    check()
    window.addEventListener('storage', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('storage', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [aside, ask, unasked])
}

/** Asks the server again each time the page is looked at again, from another tab or app or by the browser's back button. */
export function useAskWhenLookedAt(ask: () => void): void {
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') ask()
    }
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) ask()
    }
    document.addEventListener('visibilitychange', look)
    window.addEventListener('pageshow', shown)
    return () => {
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('pageshow', shown)
    }
  }, [ask])
}
