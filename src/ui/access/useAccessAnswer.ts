import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import { fetchAccessStatus, type AccessStatusResponse } from '#src/data/accessApi.ts'
import { accountHere, noteAccountHere, openPageFor, pageAccount } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS, NO_ANSWER } from '#src/data/answerLimits.ts'
import {
  ApiError,
  isAccessDenied,
  isOwnSignInWanted,
  isSignInWanted,
  onSessionEnded,
  onWriteBarred,
} from '#src/data/apiClient.ts'
import { forgetEndedWhy } from '#src/data/endedWhy.ts'
import { reason } from '#src/data/reason.ts'
import { noteChangedHands } from './changedHands'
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
 * what came back asks for a sign-in (`SignInWantedError`): the network works and the session has ended. `own` when the
 * app's own sign-in said the session has ended, and not Cloudflare Access: there is a sign-in screen to show.
 */
export interface Failure {
  message: string
  answered: boolean
  signIn: boolean
  own: boolean
}

/** What the server last said of the person, and why it has not said, when it has not. */
export interface Gate {
  access: AccessStatusResponse | null
  failure: Failure | null
}

const UNASKED: Gate = { access: null, failure: null }
/** The page is about to be loaded again for someone else (`afterWord`). It looks like `UNASKED` until it is. */
const CHANGED_HANDS: Gate = { ...UNASKED }
const SIGNED_OUT: Gate = { access: null, failure: { message: 'Signed out', answered: true, signIn: false, own: true } }
const UNANSWERED: Failure = { message: NO_ANSWER, answered: false, signIn: false, own: false }

const mayOpen = (access: AccessStatusResponse): boolean => access.status === 'allowed' && !lacksExpenseAccess(access)

/** The server ended the session on purpose, here or from another device: nothing this browser keeps of anyone's stays. */
function dropEverything(): void {
  // Said first and at once: a tab that is slower, or a save that is on its way, finds that nothing is to be kept.
  noteAccountHere('')
  void import('./forgetPerson').then(
    (person) => person.forgetPerson(),
    () => undefined,
  )
}

/**
 * What the server's word on the person means for what this browser keeps, before anything of it is shown. True when they
 * may open the app.
 */
function heard(status: AccessStatusResponse): boolean {
  noteAccountHere(status.via === 'session' ? status.account : null)
  forgetEndedWhy()
  const opens = mayOpen(status)
  if (!opens) dropSavedCopies()
  return opens
}

/**
 * What the server's word on the person leaves the gate at. A page opens for one account. When it hears of another it
 * shows nothing and loads again, once what was on screen has gone: a long import, a decision waiting out its undo or a
 * toast with a payee in it would otherwise live on under the other person.
 */
function afterWord(status: AccessStatusResponse): Gate {
  if (status.via === 'session') {
    if (pageAccount() !== null && pageAccount() !== status.account) return CHANGED_HANDS
    openPageFor(status.account)
  }
  return { access: status, failure: null }
}

/** The question on its way to the server, with the account the browser was signed in to when it was sent. */
interface Question {
  note: string | null
}

/**
 * Whether an answer is still about who is signed in. Another tab can have signed someone else in, or ended the session,
 * since the question was sent, and the answer is then about the person before, unless it names the one there now.
 */
const isCurrent = (
  { note }: Question,
  account?: string,
): boolean => accountHere() === note || accountHere() === account

/**
 * What a request that failed leaves the gate at. Asking again changes what is shown only when the server says who the
 * person is or refuses them: an app that is open, on the server's word or on a saved copy, stays open when the request
 * fails, and says so itself. On a host of the app's own sign-in a session that ran out is the server's word too, so an
 * open app goes on as it would start then, on the saved copy. On a saved copy the newest failure replaces the one before
 * when neither is the server's answer, since it says whether the trouble is the network's or the sign-in's.
 */
function afterFailure(err: unknown): (was: Gate) => Gate {
  const failure = {
    message: reason(err),
    answered: err instanceof ApiError,
    signIn: isSignInWanted(err),
    own: isOwnSignInWanted(err),
  }
  return (was) => {
    // The refusal that ended the session closed the app first (`useWordOfAnyAnswer`); it stays closed until someone is named.
    if (was === SIGNED_OUT) return was
    const first = !was.access && !was.failure
    const newer = was.failure?.answered === false && !failure.answered
    const ranOut = failure.signIn && was.access?.via === 'session'
    return isAccessDenied(err) || first || newer || ranOut ? { access: null, failure } : was
  }
}

/** No answer within the limit: what the server said last stands, and a failure that was the network's or the sign-in's gives way. */
const afterLimit = (was: Gate): Gate =>
  was.access || was.failure?.answered ? was : { access: null, failure: UNANSWERED }

/** A write was answered 402: the app stays where it is and takes no more of them. Nothing at the old address sends one. */
const afterBarred = (was: Gate): Gate =>
  was.access?.via === 'session' ? { ...was, access: { ...was.access, mayWrite: false } } : was

/**
 * What any answer can say of the person beside its own request. That the session was ended on purpose closes the app and
 * drops what the browser keeps; that the account may not write makes the app read-only where it is.
 */
function useWordOfAnyAnswer(
  tell: (confirmed: boolean) => void,
  setGate: Dispatch<SetStateAction<Gate>>,
): void {
  useEffect(() => {
    const stops = [
      onSessionEnded(() => {
        dropEverything()
        tell(false)
        setGate(SIGNED_OUT)
      }),
      onWriteBarred(() => setGate(afterBarred)),
    ]
    return () => stops.forEach((stop) => stop())
  }, [tell, setGate])
}

/** What follows from each way a question can end. The same object for as long as the gate is there. */
interface Outcomes {
  /** No answer within `ACCESS_ANSWER_MS`. The request is not ended, and what it says later still counts. */
  limit: () => void
  said: (status: AccessStatusResponse) => void
  failed: (err: unknown) => void
}

/**
 * Asks the server who is signed in, at the start and again on the `ask` it returns. One request is out at a time: asking
 * while it is on its way waits for it again, since its answer is the soonest there is and a second request would only
 * come later. Not so once another tab has changed who is signed in. The one on its way is then about the person before,
 * so it is asked anew, and the older answer is not believed (`isCurrent`), however late it comes.
 */
function useQuestion({ limit, said, failed }: Outcomes): () => void {
  const out = useRef<Question | null>(null)
  const mounted = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const ask = useCallback(
    function ask() {
      clearTimeout(timer.current)
      timer.current = setTimeout(limit, ACCESS_ANSWER_MS)
      const question = { note: accountHere() }
      if (out.current?.note === question.note) return
      out.current = question
      const believes = (account?: string): boolean => {
        if (out.current !== question) return false
        out.current = null
        if (!mounted.current) return false
        if (!isCurrent(question, account)) {
          ask()
          return false
        }
        clearTimeout(timer.current)
        return true
      }
      fetchAccessStatus().then(
        (status) => believes(status.account) && said(status),
        (err: unknown) => believes() && failed(err),
      )
    },
    [limit, said, failed],
  )
  useEffect(() => {
    if (isAdminPath()) return
    mounted.current = true
    ask()
    return () => {
      mounted.current = false
      openPageFor(null)
      clearTimeout(timer.current)
    }
  }, [ask])
  return ask
}

/**
 * What the server says of the person, and what any of its answers does to it. With no answer within `ACCESS_ANSWER_MS`
 * the gate goes on as it does for a network that failed. `confirm` asks for a refresh, and resolves true when the answer
 * names `shownFor`, the person the app is open for.
 */
export function useAccessAnswer(shownFor: RefObject<string | null>) {
  const [gate, setGate] = useState<Gate>(UNASKED)
  const asking = useRef<((confirmed: boolean) => void) | null>(null)
  const tell = useCallback((confirmed: boolean) => {
    asking.current?.(confirmed)
    asking.current = null
  }, [])
  const limit = useCallback(() => {
    tell(false)
    setGate(afterLimit)
  }, [tell])
  const said = useCallback(
    (status: AccessStatusResponse) => {
      tell(heard(status) && status.account === shownFor.current)
      setGate(afterWord(status))
    },
    [shownFor, tell],
  )
  const failed = useCallback(
    (err: unknown) => {
      tell(false)
      if (isAccessDenied(err)) dropSavedCopies()
      setGate(afterFailure(err))
    },
    [tell],
  )
  const ask = useQuestion({ limit, said, failed })
  // Once the app has gone from the page, and with it the question a browser asks before leaving unsaved edits.
  useEffect(() => {
    if (gate !== CHANGED_HANDS) return
    noteChangedHands()
    window.location.reload()
  }, [gate])
  useWordOfAnyAnswer(tell, setGate)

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
  /** Another tab has ended the session: nothing more is shown, whatever the server says of it, or if it says nothing. */
  const close = useCallback(() => {
    tell(false)
    setGate(SIGNED_OUT)
    ask()
  }, [ask, tell])
  return { ...gate, askAgain: ask, confirm, startOver, close }
}
