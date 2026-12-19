import { personOfCopy } from '#src/data/accessApi.ts'
import type { LedgerSource } from '#src/data/dataSource.ts'
import { AccessConnectionError } from './AccessConnectionError'
import { AllowedAccessView, DeniedAccessView } from './AccessGateViews'
import type { Gate } from './gateState'
import { SignInEndedContext } from './signInEnded'
import { SignInMark } from './SignInMark'
import { signInScreen } from './signInScreenChunk'
import type { SignInProblem } from './signInWords'
import { OFFLINE_GROUPS } from './useSavedCopyOwner'
import { AppLoadingScreen } from '../components/AppLoadingScreen'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { AppUnavailable } from '../components/ChunkFallbacks'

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
export function GateView({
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
  return <NobodyView waiting={unreachable && copyOwner === undefined} {...{ failure, problem, startOver }} />
}

/** With nobody to open the app for: where to sign in, what went wrong, or the wait for the server and the saved copy. */
function NobodyView({
  waiting,
  failure,
  problem,
  startOver,
}: Pick<GateViewProps, 'failure' | 'problem' | 'startOver'> & { waiting: boolean }) {
  if (failure === null || waiting) return <AppLoadingScreen label="Checking access" />
  if (!failure.own) return <AccessConnectionError error={failure.message} onRetry={startOver} />
  return (
    <ChunkBoundary
      loading={<AppLoadingScreen label="Checking access" />}
      fallback={(retry) => <AppUnavailable retry={retry} />}
    >
      <signInScreen.Component mark={<SignInMark />} ended={!failure.signIn} problem={problem} />
    </ChunkBoundary>
  )
}
