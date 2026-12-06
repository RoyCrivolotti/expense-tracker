import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { fetchAccessStatus, type AccessStatusResponse } from '#src/data/accessApi.ts'
import { ACCESS_ANSWER_MS, NO_ANSWER } from '#src/data/answerLimits.ts'
import { ApiError, isAccessDenied } from '#src/data/apiClient.ts'
import { reason } from '#src/data/reason.ts'
import { OwnerAccessAdminScreen } from './OwnerAccessAdminScreen'
import { lacksExpenseAccess } from '#src/hubNavItems.ts'
import { AllowedAccessView, DeniedAccessView } from './AccessGateViews'
import { AccessConnectionError } from './AccessConnectionError'
import { classifyAccessError } from './accessErrorKind'
import { OFFLINE_GROUPS, useSavedCopyOwner } from './useSavedCopyOwner'
import { AppLoadingSkeleton } from '../components/AppLoadingSkeleton'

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

/** `answered` when the server replied (with a refusal or an error), so this is not a network that failed. */
interface Failure {
  message: string
  answered: boolean
}

/** What the server last said of the person, and why it has not said, when it has not. */
interface Gate {
  access: AccessStatusResponse | null
  failure: Failure | null
}

const UNASKED: Gate = { access: null, failure: null }
const UNANSWERED: Failure = { message: NO_ANSWER, answered: false }

const mayOpen = (access: AccessStatusResponse): boolean => access.status === 'allowed' && !lacksExpenseAccess(access)

/**
 * What a request that failed leaves the gate at. Asking again changes what is shown only when the server says who the
 * person is or refuses them: an app that is open, on the server's word or on a saved copy, stays open when the request
 * fails, and says so itself.
 */
function afterFailure(err: unknown): (was: Gate) => Gate {
  const failure = { message: reason(err), answered: err instanceof ApiError }
  return (was) => (isAccessDenied(err) || (!was.access && !was.failure) ? { access: null, failure } : was)
}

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
      setGate((was) => (was.access || was.failure ? was : { access: null, failure: UNANSWERED }))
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
  const unreachable = failure !== null && !failure.answered && classifyAccessError(failure.message) === 'connection'
  const copyOwner = useSavedCopyOwner(access === null && unreachable)
  useEffect(() => {
    shownFor.current = access === null ? (copyOwner ?? null) : access.email
  }, [access, copyOwner])

  if (isAdminPath()) return <OwnerAccessAdminScreen />
  if (access && access.status !== 'allowed') return <DeniedAccessView access={access} />
  if (access) return <AllowedAccessView key={access.email} access={access} source={source} onRefused={askAgain} />
  if (copyOwner) {
    return (
      <AllowedAccessView
        key={copyOwner}
        access={{ status: 'allowed', email: copyOwner, groups: OFFLINE_GROUPS }}
        source={source}
        standIn={{ confirm }}
        onRefused={askAgain}
      />
    )
  }
  if (failure && !(unreachable && copyOwner === undefined)) {
    return <AccessConnectionError error={failure.message} onRetry={startOver} />
  }
  return <AppLoadingSkeleton label="Checking access" />
}
