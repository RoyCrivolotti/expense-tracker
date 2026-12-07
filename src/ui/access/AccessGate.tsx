import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { fetchAccessStatus, type AccessStatusResponse } from '#src/data/accessApi.ts'
import { ACCESS_ANSWER_MS, NO_ANSWER } from '#src/data/answerLimits.ts'
import { ApiError, isAccessDenied, isSignInWanted } from '#src/data/apiClient.ts'
import { reason } from '#src/data/reason.ts'
import { OwnerAccessAdminScreen } from './OwnerAccessAdminScreen'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'
import { AllowedAccessView, DeniedAccessView } from './AccessGateViews'
import { AccessConnectionError } from './AccessConnectionError'
import { classifyAccessError } from './accessErrorKind'
import { OFFLINE_GROUPS, useSavedCopyOwner } from './useSavedCopyOwner'
import { SignInEndedContext, useSignInEndedNotice } from './signInEnded'
import { AppLoadingSkeleton } from '../components/AppLoadingSkeleton'
import { useConnectivity } from '../hooks/useConnectivity'

function isAdminPath(): boolean {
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
interface Failure {
  message: string
  answered: boolean
  signIn: boolean
}

/** What the server last said of the person, and why it has not said, when it has not. */
interface Gate {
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
function useAccessAnswer(shownFor: RefObject<string | null>) {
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

/**
 * While the server has not said who the person is, asks it once more when the browser reports the connection back, so
 * that an app opened with no network learns what it would at a launch (the person, or that their sign-in has ended)
 * without a refresh. It is the browser's event and not a timer: nothing is asked while nothing changes.
 */
function useAskWhenBackOnline(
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
 * No word from the server on the person: the network failed, or Access asked for a sign-in, which is no refusal of
 * them. Either way a saved copy may open.
 */
function isUnreachable(failure: Failure | null): boolean {
  if (failure === null || failure.answered) return false
  return failure.signIn || classifyAccessError(failure.message) === 'connection'
}

/**
 * Asks the server who is signed in and what they may open, and shows the app, the request for access or what went
 * wrong. The page has no other way to know who is signed in: the Access session is a cookie it cannot read.
 *
 * When the network does not answer, or has not within `ACCESS_ANSWER_MS`, and this device holds a saved copy, the app
 * opens on it for the person it names, read-only: the server cannot confirm who is holding the phone, so this trusts
 * the device, and never before the server has had that time. The app asks again when the person refreshes. An answer
 * that names the same person brings the app up to date where it is, and any other answer replaces it.
 */
export function AccessGate({ source }: { source: LedgerSource }) {
  const shownFor = useRef<string | null>(null)
  const { access, failure, askAgain, confirm, startOver } = useAccessAnswer(shownFor)
  const unreachable = isUnreachable(failure)
  const copyOwner = useSavedCopyOwner(access === null && unreachable)
  useEffect(() => {
    shownFor.current = access === null ? (copyOwner ?? null) : access.email
  }, [access, copyOwner])
  useAskWhenBackOnline(access === null && unreachable, askAgain)
  // The app is open on the copy, the network works and the session has ended: the app says so, with the way back in.
  // With no network there is nowhere to sign in, and the copy says it is offline as it always does.
  const online = useConnectivity()
  const signInEnded = online && !access && Boolean(copyOwner) && Boolean(failure?.signIn)
  useSignInEndedNotice(signInEnded)
  const view = { access, failure, unreachable, copyOwner, signInEnded, source, askAgain, confirm, startOver }
  return isAdminPath() ? <OwnerAccessAdminScreen /> : <GateView {...view} />
}

interface GateViewProps extends Gate {
  unreachable: boolean
  copyOwner: string | null | undefined
  signInEnded: boolean
  source: LedgerSource
  askAgain: () => void
  confirm: () => Promise<boolean>
  startOver: () => void
}

/** What the gate shows for what the server has said, or has not. */
function GateView({
  access,
  failure,
  unreachable,
  copyOwner,
  signInEnded,
  source,
  askAgain,
  confirm,
  startOver,
}: GateViewProps) {
  if (access && access.status !== 'allowed') return <DeniedAccessView access={access} />
  if (access) {
    // Under the same provider as the copy below, so the app is not built again when the server confirms its owner.
    return (
      <SignInEndedContext value={false}>
        <AllowedAccessView key={access.email} access={access} source={source} onRefused={askAgain} />
      </SignInEndedContext>
    )
  }
  if (copyOwner) {
    return (
      <SignInEndedContext value={signInEnded}>
        <AllowedAccessView
          key={copyOwner}
          access={{ status: 'allowed', email: copyOwner, groups: OFFLINE_GROUPS }}
          source={source}
          standIn={{ confirm }}
          onRefused={askAgain}
        />
      </SignInEndedContext>
    )
  }
  if (failure && !(unreachable && copyOwner === undefined)) {
    return <AccessConnectionError error={failure.message} onRetry={startOver} />
  }
  return <AppLoadingSkeleton label="Checking access" />
}
