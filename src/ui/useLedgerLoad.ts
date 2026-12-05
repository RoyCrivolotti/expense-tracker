import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { LedgerSession } from '../data/ledgerSession'
import { isAccessDenied } from '../data/apiClient'
import { forgetLedgerSnapshot, loadLedgerSnapshot, saveLedgerSnapshot } from '../data/ledgerSnapshot'
import type { TransactionPager } from '../data/transactionPager'
import type { RefreshOutcome } from './useExpenseData'

const MIN_REFRESH_MS = 700

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const isOnline = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine)

export type Phase = 'loading' | 'ready' | 'error'

/**
 * Opens the session if the browser is online. Null when it is open, otherwise why it is not, and whether the server
 * refused the person, in which case nothing kept on this device is shown in its place.
 */
async function openOnline(
  session: LedgerSession,
  opened: () => void,
): Promise<{ message: string; denied: boolean } | null> {
  if (!isOnline()) return { message: 'You are offline and no saved data is available.', denied: false }
  try {
    await session.open()
    opened()
    return null
  } catch (failed) {
    return { message: reason(failed), denied: isAccessDenied(failed) }
  }
}

/**
 * Keeps what is held as the owner's snapshot, with the series if they belong with it (`LedgerSession.copy`). It never
 * throws and nothing waits for it.
 */
export function keep(
  session: LedgerSession,
  owner: string | undefined,
): void {
  const copy = session.copy()
  if (copy && owner) void saveLedgerSnapshot(owner, copy.held, copy.viewed, copy.series)
}

/**
 * Keeps the copy again once it can have series it did not: they arrive after the rows, when a screen first reads them,
 * and are kept only when they were read under the rows' revision (`LedgerSession.copy`). `kept` holds the series last
 * kept, so that each list is saved once.
 */
export function keepSeries(
  session: LedgerSession,
  owner: string | undefined,
  kept: RefObject<unknown>,
): void {
  const series = session.copy()?.series
  if (!series || series === kept.current) return
  kept.current = series
  keep(session, owner)
}

/**
 * Shows `month` and keeps the copy again if that read months that were not held, so that a month opened with a
 * network is still there without one. Giving months up alone saves nothing: the copy already had them.
 */
export async function viewAndKeep(
  session: LedgerSession,
  owner: string | undefined,
  month: string,
): Promise<void> {
  const before = session.getState().held?.rows
  await session.view(month)
  const after = session.getState().held?.rows
  if (before && after && [...after.keys()].some((held) => !before.has(held))) keep(session, owner)
}

interface OpenState {
  alive: RefObject<boolean>
  setPhase: (phase: Phase) => void
  setFailure: (failure: string | undefined) => void
  setSnapshotAt: (savedAt: string | undefined) => void
}

/**
 * Opens the session, or shows the owner's snapshot when it cannot be opened. The body of `useLedgerData`'s effect:
 * returns its cleanup.
 */
export function openLedger(
  session: LedgerSession,
  owner: string | undefined,
  { alive, setPhase, setFailure, setSnapshotAt }: OpenState,
): () => void {
  alive.current = true
  const restore = async (): Promise<boolean> => {
    const snapshot = owner ? await loadLedgerSnapshot(owner) : null
    if (!snapshot || !alive.current) return false
    session.restore(snapshot.held, snapshot.viewed, snapshot.series)
    setSnapshotAt(snapshot.savedAt)
    return true
  }
  const begin = async () => {
    const error = await openOnline(session, () => keep(session, owner))
    if (error?.denied && owner) void forgetLedgerSnapshot(owner)
    if (error === null || (!error.denied && (await restore()))) return setPhase('ready')
    if (!alive.current) return
    setFailure(error.message)
    setPhase('error')
  }
  void begin()
  return () => {
    alive.current = false
  }
}

interface ReloadState {
  session: LedgerSession
  pager: TransactionPager
  phase: Phase
  owner: string | undefined
  noteRead: (worked: boolean | null) => void
  alive: RefObject<boolean>
}

interface ReloadSetters {
  setPhase: (phase: Phase) => void
  setAttempt: Dispatch<SetStateAction<number>>
  setRefreshing: (refreshing: boolean) => void
  setRefreshOutcome: (outcome: RefreshOutcome) => void
}

/** A refresh: a first open again after a failure, otherwise a read of the ledger and then of the list's page. */
export function reloadLedger(
  { session, pager, phase, owner, noteRead, alive }: ReloadState,
  { setPhase, setAttempt, setRefreshing, setRefreshOutcome }: ReloadSetters,
): void {
  if (phase === 'error') {
    setPhase('loading')
    setAttempt((n) => n + 1)
    return
  }
  const startedAt = Date.now()
  setRefreshing(true)
  setRefreshOutcome(null)
  const finish = async (outcome: RefreshOutcome) => {
    const wait = MIN_REFRESH_MS - (Date.now() - startedAt)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    if (!alive.current) return
    setRefreshing(false)
    setRefreshOutcome(outcome)
  }
  session.refresh().then(
    async () => {
      keep(session, owner)
      const worked = await pager.refresh({ summary: true })
      noteRead(worked)
      return finish(worked === false ? 'fail' : 'ok')
    },
    () => finish('fail'),
  )
}
