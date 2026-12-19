import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Presence } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { holdUpdateReload } from '../hooks/updateReloadHold'
import { LeaveGuardContext, type UnsavedWork } from './leaveGuardContext'
import { LeaveSheet } from './LeaveSheet'

/** A save on its way is not asked about: it finishes whether or not the section is still there. */
const holdsEdits = (work: UnsavedWork | null): work is UnsavedWork => work !== null && !work.saving

/** The browser's own question before the page goes, while `unsaved`, unless the person has `agreed` to leave already. */
function useAskBeforeUnload(
  unsaved: boolean,
  agreedRef: RefObject<boolean>,
): void {
  useEffect(() => {
    if (!unsaved) return
    // Not every browser asks before a reload (Safari on an iPhone does not), so the app does not reload itself either.
    const release = holdUpdateReload({ asked: true })
    const warn = (event: BeforeUnloadEvent) => {
      if (agreedRef.current) return
      event.preventDefault()
      // Older engines show the browser's prompt only when this is set.
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      // Last: an update that waited for this reloads at once, and there is nothing left to ask about.
      release()
    }
  }, [unsaved, agreedRef])
}

/**
 * Holds what the current section says it would lose by being left, asks before the shell moves
 * off it, and has the browser ask before the page itself goes (reload, close, Back, or a link to
 * another app, none of which the shell sees).
 *
 * The question keeps the move that raised it, so Leave goes where the user was headed. A second
 * move asked for while the question is up replaces the first: the last click is the one meant.
 */
export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const [work, setWorkState] = useState<UnsavedWork | null>(null)
  // Read by `guardLeave` at the moment of a click, which a state read in a stale closure could miss.
  const workRef = useRef<UnsavedWork | null>(null)
  const goRef = useRef<(() => void) | null>(null)
  // Set once the person has said to leave: a move that loads the page again is not asked about a second time.
  const agreedRef = useRef(false)
  // Held apart from `open`, so the sheet keeps its text while it animates out.
  const [asked, setAsked] = useState<UnsavedWork | null>(null)
  const [open, setOpen] = useState(false)

  const guardLeave = useCallback((go: () => void) => {
    const current = workRef.current
    if (!holdsEdits(current)) {
      go()
      return
    }
    goRef.current = go
    setAsked(current)
    setOpen(true)
  }, [])

  const stay = useCallback(() => {
    goRef.current = null
    setOpen(false)
  }, [])

  // Taken out of the ref first: a second press while the sheet leaves cannot move twice.
  const leave = useCallback(() => {
    const go = goRef.current
    goRef.current = null
    setOpen(false)
    agreedRef.current = go !== null
    go?.()
  }, [])

  const setWork = useCallback(
    (next: UnsavedWork | null) => {
      workRef.current = next
      agreedRef.current = false
      setWorkState(next)
      // The edits went (saved, or put back by a refresh) with the question still up: nothing is
      // left to lose, so the move the user asked for happens instead of a warning that is not true.
      if (goRef.current && !holdsEdits(next)) leave()
    },
    [leave],
  )

  useAskBeforeUnload(work !== null, agreedRef)

  const api = useMemo(() => ({ setWork, guardLeave }), [setWork, guardLeave])
  return (
    <LeaveGuardContext.Provider value={api}>
      {children}
      <Presence show={open} exitMs={EXIT_MS.sheet}>
        {asked ? <LeaveSheet work={asked} onLeave={leave} onStay={stay} /> : null}
      </Presence>
    </LeaveGuardContext.Provider>
  )
}
