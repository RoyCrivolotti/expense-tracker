import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import { fetchAccessStatus, type AccessStatusResponse } from '#src/data/accessApi.ts'
import { accountHere, isSigningIn, openPageFor, settleSigningIn } from '#src/data/accountHere.ts'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import { ApiError, isAccessDenied, isSignInWanted, onSessionEnded, onWriteBarred } from '#src/data/apiClient.ts'
import { noteEndedWhy, type EndedWhy } from '#src/data/endedWhy.ts'
import { isUnused, noteUsedUnasked } from '#src/data/unusedDays.ts'
import { isReloadHeld } from '../hooks/updateReloadHold'
import { useAskWhenSignInLeft } from './askWhen'
import { useLoadedAgain } from './changedHands'
import {
  CHANGED_HANDS,
  SIGNED_OUT,
  UNASKED,
  afterBarred,
  afterFailure,
  afterLimit,
  afterWord,
  type Gate,
} from './gateState'
import { dropEverything, dropSavedCopies, heard } from './dropKept'

export function isAdminPath(): boolean {
  return window.location.pathname.startsWith('/access/admin')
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

/** With no word from the server, an app that is open in front of someone is being used all the same. */
function usedUnasked(): void {
  if (document.visibilityState === 'visible') noteUsedUnasked()
}

/**
 * What any answer can say of the person beside its own request. That the session was ended on purpose closes the app and
 * drops what the browser keeps; that the account may not write makes the app read-only where it is. Returns the call that
 * closes the app the same way once the server has ended the session because the person asked it to here.
 */
function useWordOfAnyAnswer(
  tell: (confirmed: boolean) => void,
  setGate: Dispatch<SetStateAction<Gate>>,
): (why: EndedWhy) => void {
  const closed = useCallback(() => {
    dropEverything()
    tell(false)
    setGate(SIGNED_OUT)
  }, [tell, setGate])
  useEffect(() => {
    const stops = [onSessionEnded(closed), onWriteBarred(() => setGate(afterBarred))]
    return () => stops.forEach((stop) => stop())
  }, [closed, setGate])
  return useCallback(
    (why) => {
      noteEndedWhy(why)
      closed()
    },
    [closed],
  )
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

/** The refresh that waits to hear whether the server names the person, and the call that tells it. */
function useConfirmation(): [tell: (confirmed: boolean) => void, wait: () => Promise<boolean>] {
  const asking = useRef<((confirmed: boolean) => void) | null>(null)
  const tell = useCallback((confirmed: boolean) => {
    asking.current?.(confirmed)
    asking.current = null
  }, [])
  const wait = useCallback(() => {
    tell(false)
    return new Promise<boolean>((resolve) => {
      asking.current = resolve
    })
  }, [tell])
  return [tell, wait]
}

/**
 * What the server says of the person, and what any of its answers does to it. With no answer within `ACCESS_ANSWER_MS`
 * the gate goes on as it does for a network that failed. `confirm` asks for a refresh, and resolves true when the answer
 * names `shownFor`, the person the app is open for.
 */
export function useAccessAnswer(shownFor: RefObject<string | null>) {
  const [gate, setGate] = useState<Gate>(UNASKED)
  const [aside, setAside] = useState(false)
  const unasked = useRef(false)
  const [tell, wait] = useConfirmation()
  const limit = useCallback(() => {
    tell(false)
    setGate(afterLimit(isUnused(shownFor.current)))
    usedUnasked()
  }, [shownFor, tell])
  const said = useCallback(
    (status: AccessStatusResponse) => {
      unasked.current = false
      const opens = heard(status)
      // Another tab may be about to change whose session it is: nothing opens on this answer, and it is asked again.
      setAside(isSigningIn())
      if (isSigningIn()) return
      tell(opens && status.account === shownFor.current)
      setGate(afterWord(status))
    },
    [shownFor, tell],
  )
  const failed = useCallback(
    (err: unknown) => {
      tell(false)
      if (isAccessDenied(err)) dropSavedCopies()
      if (isSignInWanted(err)) settleSigningIn(false)
      const unused = isUnused(shownFor.current)
      // Asked behind the person's back, it does not take a form or edits from under them: their own Save says it. One
      // that nobody has touched for 7 days is not being typed in, and may be in front of somebody else.
      const spared = unasked.current && isSignInWanted(err) && isReloadHeld() && !unused
      unasked.current = false
      if (!(err instanceof ApiError || isSignInWanted(err))) usedUnasked()
      if (!spared) setGate(afterFailure(err, unused))
    },
    [shownFor, tell],
  )
  const ask = useQuestion({ limit, said, failed })
  useAskWhenSignInLeft(aside, ask, unasked)
  useLoadedAgain(gate === CHANGED_HANDS)
  const signedOut = useWordOfAnyAnswer(tell, setGate)

  /** Asks with nothing pressed, so that the answer leaves what is being typed. */
  const askBehind = useCallback(() => {
    unasked.current = true
    ask()
  }, [ask])
  const confirm = useCallback(() => {
    const confirmed = wait()
    ask()
    return confirmed
  }, [ask, wait])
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
  return { ...gate, askAgain: ask, askBehind, confirm, startOver, close, signedOut }
}
