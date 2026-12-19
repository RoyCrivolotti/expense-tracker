import { useCallback, useEffect, useRef, useState } from 'react'
import { personOfCopy } from '#src/data/accessApi.ts'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { OwnerAccessAdminScreen } from './OwnerAccessAdminScreen'
import { AllowedAccessView, DeniedAccessView } from './AccessGateViews'
import { AccessConnectionError } from './AccessConnectionError'
import { classifyAccessError } from './accessErrorKind'
import { OFFLINE_GROUPS, useSavedCopyOwner } from './useSavedCopyOwner'
import { SignInMark } from './SignInMark'
import { SessionOf } from './SessionOf'
import { SignInAgain } from './SignInAgain'
import { signInScreen } from './signInScreenChunk'
import { SignInEndedContext } from './signInEnded'
import { NOT_LOADED, SIGNING_IN, arrivalShown, signInArrived, type Arrival } from './signInArrival'
import type { SignInProblem } from './signInWords'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { AppUnavailable } from '../components/ChunkFallbacks'
import { AppLoadingScreen } from '../components/AppLoadingScreen'
import { useConnectivity } from '../hooks/useConnectivity'
import { useReload } from '../hooks/useReload'
import { useToast } from '../hooks/useToast'
import { useAskWhenAccountChanges, useAskWhenBackOnline, useAskWhenSignedInElsewhere } from './askWhen'
import { CHANGED_HANDS, takeChangedHands } from './changedHands'
import { type Failure, type Gate, isAdminPath, useAccessAnswer } from './useAccessAnswer'
import { useSignInAgain } from './useSignInAgain'

/**
 * No word from the server on the person: the network failed, or Access asked for a sign-in, which is no refusal of
 * them. Either way a saved copy may open.
 */
function isUnreachable(failure: Failure | null): boolean {
  if (failure === null || failure.answered) return false
  return failure.signIn || classifyAccessError(failure.message) === 'connection'
}

const isOwn = (failure: Failure | null): boolean => failure?.own === true

/**
 * The outcome of the sign-in this page load came back from, once it is known; undefined while the hand-over is being
 * redeemed. Nobody is asked who is signed in before then: the answer would be about the session before it.
 */
function useSignInReturn(): Arrival | undefined {
  const [finishing] = useState(signInArrived)
  const [outcome, setOutcome] = useState<Arrival | undefined>(finishing === null ? { problem: null } : undefined)
  useEffect(() => {
    let active = true
    void finishing?.then((found) => {
      // Said once: a page loaded again later, for another person, does not say it again.
      arrivalShown()
      if (active) setOutcome(found)
    })
    return () => {
      active = false
    }
  }, [finishing])
  return outcome
}

/** The page was loaded again for another account (`useAccessAnswer`): once it is open for them, it says so. */
function useChangedHandsLine(open: boolean): void {
  const { showToast } = useToast()
  useEffect(() => {
    if (open && takeChangedHands()) showToast(CHANGED_HANDS, 'info')
  }, [open, showToast])
}

/**
 * What went wrong with the sign-in this page came back from, until the server has named someone or the person has closed
 * the sheet that said it. It is over then: the next time there is something to say, it is for another reason.
 */
function useProblemUntilNamed(
  returned: SignInProblem | null,
  named: boolean,
): [SignInProblem | null, () => void] {
  const [problem, setProblem] = useState(returned)
  if (named && problem !== null) setProblem(null)
  return [problem, useCallback(() => setProblem(null), [])]
}

/**
 * Finishes a sign-in this page load came back from, if any, and then hands over to the gate. While it does, the Keel
 * mark stays up, and a screen reader hears that the person is being signed in. If the code that finishes it did not load
 * the person is told, and nobody is asked who is signed in: trying again finishes the sign-in they came back from.
 */
export function AccessGate({ source }: { source: LedgerSource }) {
  const returned = useSignInReturn()
  const reload = useReload()
  if (returned === undefined) return <AppLoadingScreen label={SIGNING_IN} />
  if (returned === NOT_LOADED) return <AppUnavailable retry={reload} />
  return <AskingGate source={source} problem={returned.problem} />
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
function AskingGate({ source, problem: returned }: { source: LedgerSource; problem: SignInProblem | null }) {
  const shownFor = useRef<string | null>(null)
  const { access, failure, askAgain, confirm, startOver, close, signedOut } = useAccessAnswer(shownFor)
  const [problem, problemSeen] = useProblemUntilNamed(returned, access !== null)
  const unreachable = isUnreachable(failure)
  const copyOwner = useSavedCopyOwner(access === null && unreachable)
  const onCopy = access === null && Boolean(copyOwner)
  const account = access === null ? (copyOwner ?? null) : access.account
  useEffect(() => {
    shownFor.current = account
  }, [account])
  // A copy is the last person's, and nothing typed is on it: it goes before the server has said whose the session is.
  useAskWhenAccountChanges(account, onCopy ? startOver : askAgain, close)
  useAskWhenBackOnline(access === null && unreachable, askAgain)
  const own = isOwn(failure)
  useAskWhenSignedInElsewhere(account === null && own, askAgain)
  // The app is open on the copy, the network works and the session has ended: the app says so, with the way back in.
  // With no network there is nowhere to sign in, and the copy says it is offline as it always does.
  const online = useConnectivity()
  const signInEnded = online && onCopy && failure?.signIn === true
  const signInAgain = useSignInAgain({
    access,
    onCopy,
    ended: signInEnded,
    own,
    problem,
    problemSeen,
    ask: askAgain,
  })
  useChangedHandsLine(access !== null)
  const view = { access, failure, unreachable, copyOwner, signInEnded, source, problem, askAgain, confirm, startOver }
  if (isAdminPath()) return <OwnerAccessAdminScreen />
  return (
    <>
      <SessionOf access={access} copyOwner={copyOwner} ask={askAgain} signedOut={signedOut}>
        <GateView {...view} />
      </SessionOf>
      <SignInAgain {...signInAgain} />
    </>
  )
}

interface GateViewProps extends Gate {
  unreachable: boolean
  copyOwner: string | null | undefined
  signInEnded: boolean
  source: LedgerSource
  problem: SignInProblem | null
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
  problem,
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
          standIn={{ confirm, signInEnded: signInEnded && failure?.own }}
          onRefused={askAgain}
        />
      </SignInEndedContext>
    )
  }
  if (failure && !(unreachable && copyOwner === undefined)) {
    if (failure.own) {
      return (
        <ChunkBoundary
          loading={<AppLoadingScreen label="Checking access" />}
          fallback={(retry) => <AppUnavailable retry={retry} />}
        >
          <signInScreen.Component mark={<SignInMark />} ended={!failure.signIn} problem={problem} />
        </ChunkBoundary>
      )
    }
    return <AccessConnectionError error={failure.message} onRetry={startOver} />
  }
  return <AppLoadingScreen label="Checking access" />
}
