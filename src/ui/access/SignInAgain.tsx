import { Suspense, useEffect } from 'react'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { useToast } from '../hooks/useToast'
import { signInAgainSheet } from './signInAgainChunk'
import type { SignInProblem } from './signInWords'

/** For a sheet whose file could not be had: what it says itself of a server that does not answer (`signInWords.ts`). */
const SHEET_UNREACHABLE = 'Can’t reach Keel. Check your connection and try again.'

function SheetUnreachable({ onClose }: { onClose: () => void }) {
  const { showToast } = useToast()
  useEffect(() => {
    showToast(SHEET_UNREACHABLE, 'warning')
    onClose()
  }, [showToast, onClose])
  return null
}

/** What the sheet was asked for with (`useSignInAgain`), null while it is closed. */
export interface AskedSheet {
  asked: { formOpen: boolean; onCopy: boolean } | null
  problem: SignInProblem | null
  close: () => void
}

/** The sheet that signs in again over the app, while it is asked for. */
export function SignInAgain({ asked, problem, close }: AskedSheet) {
  return (
    <PresenceValue value={asked} exitMs={EXIT_MS.sheet}>
      {({ formOpen, onCopy }) => (
        <ChunkBoundary fallback={<SheetUnreachable onClose={close} />}>
          <Suspense>
            <signInAgainSheet.Component formOpen={formOpen} onCopy={onCopy} problem={problem} onClose={close} />
          </Suspense>
        </ChunkBoundary>
      )}
    </PresenceValue>
  )
}
