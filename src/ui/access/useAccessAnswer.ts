import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { fetchAccessStatus, type AccessStatusResponse } from '#src/data/accessApi.ts'
import { ACCESS_ANSWER_MS, NO_ANSWER } from '#src/data/answerLimits.ts'
import { ApiError, isAccessDenied, isSignInWanted } from '#src/data/apiClient.ts'
import { reason } from '#src/data/reason.ts'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'

export function isAdminPath(): boolean {
  return window.location.pathname.startsWith('/access/admin')
}

/** The server said the person may not read what this device kept (not allowed, or not into Expenses), so none of it stays for the next time the network is out. */
function dropSavedCopies(): void {
  void import('#src/data/savedCopy.ts').then(
    (copy) => copy.forgetSavedCopies(),
    () => undefined,
  )
}

/**
 * `answered` when the server replied (with a refusal or an error), so this is not a network that failed. `signIn` when
 * what came back was Access asking for a sign-in: the network works and the session has ended.
 */
export interface Failure {
  message: string
  answered: boolean
  signIn: boolean
}

/** What the server last said of the person, and why it has not said, when it has not. */
export interface Gate {
  access: AccessStatusResponse | null
  failure: Failure | null
}

const UNASKED: Gate = { access: null, failure: null }
const UNANSWERED: Failure = { message: NO_ANSWER, answered: false, signIn: false }

const mayOpen = (access: AccessStatusResponse): boolean => access.status === 'allowed' && !lacksExpenseAccess(access)

/**
 * What a request that failed leaves the gate at. Asking again changes what is shown only when the server says who the
 * person is or refuses them: an app that is open, on the server's word or on a saved copy, stays open when the request
 * fails, and says so itself. On a saved copy the newest failure replaces the one before when neither is the server's
 * answer, since it says whether the trouble is the network's or the sign-in's.
 */
function afterFailure(err: unknown): (was: Gate) => Gate {
  const failure = { message: reason(err), answered: err instanceof ApiError, signIn: isSignInWanted(err) }
  return (was) => {
    const first = !was.access && !was.failure
    const newer = was.failure?.answered === false && !failure.answered
    return isAccessDenied(err) || first || newer ? { access: null, failure } : was
  }
}

/** No answer within the limit: what the server said last stands, and a failure that was the network's or the sign-in's gives way. */
const afterLimit = (was: Gate): Gate =>
  was.access || was.failure?.answered ? was : { access: null, failure: UNANSWERED }

/**
 * What the server says of the person, asked at the start and again on `askAgain`. With no answer within
 * `ACCESS_ANSWER_MS` the gate goes on as it does for a network that failed; the request is not ended, and what it says
 * later still counts. One request is out at a time: asking while it is on its way waits for it again, since its answer
 * is the soonest there is and a second request would only come later. `confirm` asks for a refresh, and resolves true
 * when the answer names `shownFor`, the person the app is open for.
 */
export function useAccessAnswer(shownFor: RefObject<string | null>) {
  const [gate, setGate] = useState<Gate>(UNASKED)
  const asking = useRef<((confirmed: boolean) => void) | null>(null)
  const out = useRef(false)
  const mounted = useRef(false)
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tell = useCallback((confirmed: boolean) => {
    asking.current?.(confirmed)
    asking.current = null
  }, [])

  const ask = useCallback(() => {
    clearTimeout(limit.current)
    limit.current = setTimeout(() => {
      tell(false)
      setGate(afterLimit)
    }, ACCESS_ANSWER_MS)
    if (out.current) return
    out.current = true
    const answered = () => {
      out.current = false
      clearTimeout(limit.current)
      return mounted.current
    }
    fetchAccessStatus().then(
      (status) => {
        if (!answered()) return
        if (!mayOpen(status)) dropSavedCopies()
        tell(mayOpen(status) && status.email === shownFor.current)
        setGate({ access: status, failure: null })
      },
      (err: unknown) => {
        if (!answered()) return
        tell(false)
        if (isAccessDenied(err)) dropSavedCopies()
        setGate(afterFailure(err))
      },
    )
  }, [shownFor, tell])

  useEffect(() => {
    if (isAdminPath()) return
    mounted.current = true
    ask()
    return () => {
      mounted.current = false
      clearTimeout(limit.current)
    }
  }, [ask])

  const confirm = useCallback(() => {
    tell(false)
    return new Promise<boolean>((resolve) => {
      asking.current = resolve
      ask()
    })
  }, [ask, tell])
  /** Try again, from the screen that says the server did not answer: the wait shows again. */
  const startOver = useCallback(() => {
    setGate(UNASKED)
    ask()
  }, [ask])
  return { ...gate, askAgain: ask, confirm, startOver }
}
