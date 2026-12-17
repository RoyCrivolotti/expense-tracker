import { useEffect, useRef } from 'react'
import { personOfCopy } from '#src/data/accessApi.ts'
import { accountHere, isAccountHere } from '#src/data/accountHere.ts'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { OwnerAccessAdminScreen } from './OwnerAccessAdminScreen'
import { AllowedAccessView, DeniedAccessView } from './AccessGateViews'
import { AccessConnectionError } from './AccessConnectionError'
import { classifyAccessError } from './accessErrorKind'
import { OFFLINE_GROUPS, useSavedCopyOwner } from './useSavedCopyOwner'
import { SignInEndedContext, useSignInEndedNotice } from './signInEnded'
import { AppLoadingScreen } from '../components/AppLoadingScreen'
import { useConnectivity } from '../hooks/useConnectivity'
import { type Failure, type Gate, isAdminPath, useAccessAnswer } from './useAccessAnswer'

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
 * Every tab of a browser shares one session on a host of the app's own sign-in, so a tab can be left open on `account`
 * after another has signed someone else in or ended the session. It asks the server when it is told of that, or is
 * looked at again after it, since a tab asleep is told nothing. That the session was ended is already known, so there it
 * closes first. At the old address no tab is told, and nothing is asked.
 */
function useAskWhenAccountChanges(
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
  const { access, failure, askAgain, confirm, startOver, close } = useAccessAnswer(shownFor)
  const unreachable = isUnreachable(failure)
  const copyOwner = useSavedCopyOwner(access === null && unreachable)
  const account = access === null ? (copyOwner ?? null) : access.account
  useEffect(() => {
    shownFor.current = account
  }, [account])
  useAskWhenAccountChanges(account, askAgain, close)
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
        <AllowedAccessView
          key={access.account}
          access={access}
          source={source}
          confirm={access.via === 'session' ? confirm : undefined}
          onRefused={askAgain}
        />
      </SignInEndedContext>
    )
  }
  if (copyOwner) {
    return (
      <SignInEndedContext value={signInEnded}>
        <AllowedAccessView
          key={copyOwner}
          access={{ ...personOfCopy(copyOwner), groups: OFFLINE_GROUPS }}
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
  return <AppLoadingScreen label="Checking access" />
}
