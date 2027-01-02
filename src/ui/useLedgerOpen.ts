import { useCallback, useEffect, useRef, useState } from 'react'
import type { LedgerSession } from '../data/ledgerSession'
import type { TransactionPager } from '../data/transactionPager'
import { LedgerStart } from './ledgerStart'
import type { RefreshOutcome } from './expenseModel'
import { type Phase, reloadLedger } from './useLedgerLoad'

export interface StandIn {
  confirm: () => Promise<boolean>
  signInEnded?: boolean | undefined
}

export interface OpenOptions {
  /**
   * Whose snapshot to keep and to fall back on, or none to keep no snapshot. The snapshot is the signed-in
   * owner's alone (see `ledgerSnapshot.ts`).
   */
  owner?: string | undefined
  /**
   * Set while the server has not said who is signed in, and `owner` is the person a saved copy names: only that copy
   * is shown. `confirm` asks the server, and resolves true when it names the owner; the ledger is read once it has.
   * `signInEnded` says that the copy is shown because their sign-in ended, and not because the server was out of reach.
   */
  standIn?: StandIn | undefined
  /** The same question, asked before each refresh of an app the server has named the owner of (`ExpensesAppProps`). */
  confirm?: (() => Promise<boolean>) | undefined
  /** The server refused the person a read of the ledger (a 401 or 403), and what was shown of it has been taken away. */
  onRefused?: (() => void) | undefined
}

/**
 * True from the moment the server names the owner of a copy that was shown because their sign-in had ended. Decided while
 * rendering: one drawing in between would say that the server could not be reached, which it was.
 */
function useSignedInAgain(
  standIn: StandIn | undefined,
  signedIn: () => void,
): boolean {
  const confirmed = standIn === undefined
  const signInEnded = standIn?.signInEnded === true
  const [was, setWas] = useState({ confirmed, signInEnded, again: false })
  if (was.confirmed !== confirmed || (!confirmed && was.signInEnded !== signInEnded)) {
    const again = confirmed && was.signInEnded
    setWas({ confirmed, signInEnded, again })
    if (again) signedIn()
  }
  return was.again
}

/** What became of the last refresh. Once it is known, nothing is being read behind the copy any more. */
function useOutcome(setCatchingUp: (catchingUp: boolean) => void) {
  const [outcome, setOutcome] = useState<RefreshOutcome>(null)
  const note = useCallback(
    (next: RefreshOutcome) => {
      if (next !== null) setCatchingUp(false)
      setOutcome(next)
    },
    [setCatchingUp],
  )
  return [outcome, note] as const
}

/**
 * The start of a ledger (`LedgerStart`) and its refresh (`reloadLedger`), as what the screens are told of them: the
 * phase, the failure, when the copy shown was saved, and whether the server is being read behind it.
 */
export function useLedgerOpen(
  session: LedgerSession,
  pager: TransactionPager,
  options: OpenOptions | undefined,
  noteRead: (worked: boolean | null) => void,
) {
  const owner = options?.owner
  const latest = useRef(options)
  const [phase, setPhase] = useState<Phase>('loading')
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const [snapshotAt, setSnapshotAt] = useState<string | undefined>(undefined)
  const [refreshing, setRefreshing] = useState(false)
  const [catchingUp, setCatchingUp] = useState(false)
  const [refreshOutcome, setRefreshOutcome] = useOutcome(setCatchingUp)
  const alive = useRef(true)
  const busy = useRef(false)
  useEffect(() => {
    latest.current = options
    busy.current = refreshing
  })
  const onRefused = useCallback(() => latest.current?.onRefused?.(), [])

  const start = useRef<LedgerStart | null>(null)
  useEffect(() => {
    const state = { alive, setPhase, setFailure, setSnapshotAt, setCatchingUp, setRefreshOutcome }
    start.current = new LedgerStart(
      session,
      { owner, standIn: latest.current?.standIn !== undefined, confirm: () => latest.current?.confirm, onRefused },
      state,
    )
    return start.current.stop
  }, [session, owner, onRefused, setRefreshOutcome])
  // The server has named the owner. A refresh the user asked for reads the ledger itself, so this stands back for it.
  const confirmed = options?.standIn === undefined
  const again = useSignedInAgain(options?.standIn, () => setCatchingUp(true))
  useEffect(() => {
    if (confirmed && !busy.current) start.current?.confirmed(again)
  }, [confirmed, again])

  const reload = useCallback(
    () =>
      reloadLedger(
        {
          session,
          pager,
          phase,
          owner,
          noteRead,
          alive,
          start: start.current,
          confirm: latest.current?.standIn?.confirm ?? latest.current?.confirm,
          onRefused,
        },
        { setPhase, setFailure, setRefreshing, setRefreshOutcome },
      ),
    [session, pager, phase, owner, noteRead, onRefused, setRefreshOutcome],
  )
  return { phase, failure, snapshotAt, catchingUp, refreshing, refreshOutcome, reload }
}
