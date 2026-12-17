import type { RefObject } from 'react'
import type { LedgerSession } from '../data/ledgerSession'
import { isAccessDenied } from '../data/apiClient'
import { forgetLedgerSnapshot, saveLedgerSnapshot } from '../data/ledgerSnapshot'
import { reason } from '../data/reason'
import type { TransactionPager } from '../data/transactionPager'
import type { LedgerStart } from './ledgerStart'
import type { RefreshOutcome } from './useExpenseData'

const MIN_REFRESH_MS = 700

export type Phase = 'loading' | 'ready' | 'error'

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

interface ReloadState {
  session: LedgerSession
  pager: TransactionPager
  phase: Phase
  owner: string | undefined
  noteRead: (worked: boolean | null) => void
  alive: RefObject<boolean>
  /** The start of this ledger, which a failed one is tried again through, and whose read a refresh waits for. */
  start: LedgerStart | null
  /**
   * Set while the server has not said who is signed in, and where that can change under an open app: asks it, and
   * resolves true when it names the owner. The ledger is read only then, since a read made for someone else would be
   * kept under the owner's name.
   */
  confirm: (() => Promise<boolean>) | undefined
  onRefused: (() => void) | undefined
}

interface ReloadSetters {
  setPhase: (phase: Phase) => void
  setFailure: (failure: string | undefined) => void
  setRefreshing: (refreshing: boolean) => void
  setRefreshOutcome: (outcome: RefreshOutcome) => void
}

/**
 * A refresh: the start tried again after a failure, otherwise a read of the ledger and then of the list's page. While
 * the start's own read behind a saved copy is still on its way the refresh waits for that one: nothing can have been
 * written since it was made, and it answers sooner than a second read would. A read the server refuses the person (a
 * 401 or 403) takes their copy off the device and the data off the screen.
 */
export function reloadLedger(
  { session, pager, phase, owner, noteRead, alive, start, confirm, onRefused }: ReloadState,
  { setPhase, setFailure, setRefreshing, setRefreshOutcome }: ReloadSetters,
): void {
  if (phase === 'error') return void start?.again()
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
  const read = async (): Promise<RefreshOutcome> => {
    if (confirm && !(await confirm())) return 'fail'
    const out = start?.pending()
    if (!(out && (await out))) await session.refresh()
    keep(session, owner)
    const worked = await pager.refresh({ summary: true })
    noteRead(worked)
    return worked === false ? 'fail' : 'ok'
  }
  read().then(finish, (failed: unknown) => {
    if (isAccessDenied(failed) && alive.current) {
      if (owner) void forgetLedgerSnapshot(owner)
      setFailure(reason(failed))
      setPhase('error')
      onRefused?.()
    }
    return finish('fail')
  })
}
