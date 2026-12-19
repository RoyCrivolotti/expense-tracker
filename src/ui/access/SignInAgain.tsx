import { useEffect } from 'react'
import { CANT_REACH } from '#src/boot/startMessages.ts'
import { ChunkBoundary } from '../components/ChunkBoundary'
import { forgetFailedParts } from '../components/chunked'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { useToast } from '../hooks/useToast'
import { signInAgainSheet } from './signInAgainChunk'
import type { SignInProblem } from './signInWords'

/**
 * Stands in for a sheet whose file could not be had, or takes too long. It says so in a toast and goes, and the notice that
 * opened it is back with its button, which then asks for the file anew. It offers no reload, unlike other parts: the sheet
 * is asked for over a form that could not be saved, and a reload would throw that away.
 */
function SheetUnreachable({ onClose }: { onClose: () => void }) {
  const { showToast } = useToast()
  useEffect(() => {
    forgetFailedParts()
    showToast(CANT_REACH, 'warning')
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
        <ChunkBoundary fallback={() => <SheetUnreachable onClose={close} />}>
          <signInAgainSheet.Component formOpen={formOpen} onCopy={onCopy} problem={problem} onClose={close} />
        </ChunkBoundary>
      )}
    </PresenceValue>
  )
}
