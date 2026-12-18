/** When the gate asks the server again who is signed in, with nothing pressed. */
import { useEffect, type RefObject } from 'react'
import { signInLeft } from '#src/data/accountHere.ts'
import { SIGN_IN_ANSWER_MS } from '#src/data/answerLimits.ts'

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
