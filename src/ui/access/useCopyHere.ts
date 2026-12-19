import { useEffect } from 'react'
import { classifyAccessError } from './accessErrorKind'
import { dropUnusedCopy } from './dropKept'
import type { Failure, Gate } from './gateState'
import type { UnusedCopy } from './signInWords'
import { useSavedCopy } from './useSavedCopy'

/**
 * No word from the server on the person: the network failed, or Access asked for a sign-in, which is no refusal of
 * them. Either way a saved copy may open.
 */
function isUnreachable(failure: Failure | null): boolean {
  if (failure === null || failure.answered) return false
  return failure.signIn || classifyAccessError(failure.message) === 'connection'
}

/**
 * What became of the copy of a computer that went unused for 7 days. It is not shown, and it is removed only once the
 * server has said that the session is over: until then all there is to go by is the computer's own clock.
 */
function useUnusedCopy(
  unused: boolean,
  failure: Failure | null,
): UnusedCopy | null {
  // Asked of the store whatever the look-up found: it passes over a copy that an older build of the app saved, and over
  // one that has another beside it. Only the app's own sign-in says it: a network that answers for the server does not.
  const over = failure?.own === true && failure.signIn
  useEffect(() => {
    if (over) dropUnusedCopy()
  }, [over])
  if (!unused) return null
  return over ? 'removed' : 'hidden'
}

/**
 * Whose saved copy may stand in for the server, which has no word on the person: undefined while it is looked up, null
 * when there is none to show. `unusedCopy` is set when there is one and it went unused for too long to be shown.
 */
export function useCopyHere({ access, failure }: Gate): {
  unreachable: boolean
  copyOwner: string | null | undefined
  /** The app is open on the copy. */
  onCopy: boolean
  unusedCopy: UnusedCopy | null
} {
  const unreachable = isUnreachable(failure)
  const copy = useSavedCopy(access === null && unreachable)
  const unusedCopy = useUnusedCopy(copy?.unused === true, failure)
  const copyOwner = unusedCopy ? null : copy && copy.owner
  return { unreachable, copyOwner, onCopy: access === null && Boolean(copyOwner), unusedCopy }
}
