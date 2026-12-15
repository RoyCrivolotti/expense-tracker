import { useCallback, useEffect, useRef, useState } from 'react'
import type { LedgerSession } from '../data/ledgerSession'
import type { TransactionPager } from '../data/transactionPager'
import { LedgerStart } from './ledgerStart'
import type { RefreshOutcome } from './useExpenseData'
import { type Phase, reloadLedger } from './useLedgerLoad'

export interface OpenOptions {
  /**
   * Whose snapshot to keep and to fall back on, or none to keep no snapshot. The snapshot is the signed-in
   * owner's alone (see `ledgerSnapshot.ts`).
   */
  owner?: string | undefined
  /**
   * Set while the server has not said who is signed in, and `owner` is the person a saved copy names: only that copy
   * is shown. `confirm` asks the server, and resolves true when it names the owner; the ledger is read once it has.
   */
  standIn?: { confirm: () => Promise<boolean> } | undefined
  /** The same question, asked before each refresh of an app the server has named the owner of (`ExpensesAppProps`). */
  confirm?: (() => Promise<boolean>) | undefined
  /** The server refused the person a read of the ledger (a 401 or 403), and what was shown of it has been taken away. */
  onRefused?: (() => void) | undefined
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
  const [refreshOutcome, setRefreshOutcome] = useState<RefreshOutcome>(null)
  const [catchingUp, setCatchingUp] = useState(false)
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
      { owner, standIn: latest.current?.standIn !== undefined, onRefused },
      state,
    )
    return start.current.stop
  }, [session, owner, onRefused])
  // The server has named the owner. A refresh the user asked for reads the ledger itself, so this stands back for it.
  const confirmed = options?.standIn === undefined
  useEffect(() => {
    if (confirmed && !busy.current) start.current?.confirmed()
  }, [confirmed])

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
    [session, pager, phase, owner, noteRead, onRefused],
  )
  return { phase, failure, snapshotAt, catchingUp, refreshing, refreshOutcome, reload }
}
