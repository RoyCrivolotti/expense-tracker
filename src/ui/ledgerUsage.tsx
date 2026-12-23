import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Usage } from '../domain/data/usage'
import type { LedgerUsage } from '../data/ledgerUsage'
import type { UsageKind, UsageView } from './definitions/recordUsage'
import { UsageNote } from './ledgerUsageNote'
import { NOTE_WORDS } from './ledgerUsageWords'
import type { ExpenseModel } from './useExpenseData'

/** What names one record according to the server's counts, which are the whole ledger's. */
export function usageCount(
  usage: Usage,
  kind: UsageKind,
  id: number,
): number {
  if (kind === 'flag') return usage.flags.find((f) => f.id === id)?.transactions ?? 0
  if (kind === 'label') return usage.labels.find((l) => l.id === id)?.transactions ?? 0
  if (kind === 'category') {
    const c = usage.categories.find((record) => record.id === id)
    return c ? c.transactions + c.plans : 0
  }
  const a = usage.accounts.find((record) => record.id === id)
  return a ? a.transactions + a.plans + a.statements : 0
}

function useCounts(
  store: LedgerUsage,
  heldRevision: string | null,
): UsageView {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  useEffect(() => store.watch(), [store])
  useEffect(() => {
    const { usage } = store.getState()
    if (usage !== null && heldRevision !== null && usage.revision !== heldRevision) store.refresh()
  }, [store, heldRevision])
  return useMemo<UsageView>(() => {
    const { usage, loading, stale, error } = state
    const behind = usage !== null && heldRevision !== null && usage.revision !== heldRevision
    const note = error !== null ? 'failed' : loading || usage === null ? 'reading' : stale || behind ? 'stale' : null
    return {
      count: (
        kind,
        id,
      ) => (usage === null ? null : usageCount(usage, kind, id)),
      note,
      notice: note === null ? null : <UsageNote note={note} refresh={store.refresh} />,
      words: note === null ? null : NOTE_WORDS[note],
    }
  }, [store, state, heldRevision])
}

/**
 * The counts for a model of a ledger read in parts, which are the server's, since a window does not hold every row:
 * read when a screen that shows them is on, again after a write that could change them and when the rows were read at
 * another revision than the counts, and flagged while they are being read, may be out of date or could not be read.
 * `heldRevision` is the revision the rows were read under, null after a write of this browser's, which says nothing of
 * other tabs.
 */
export function ledgerUsageHook(
  store: LedgerUsage,
  heldRevision: string | null,
): (model: ExpenseModel) => UsageView {
  return () => useCounts(store, heldRevision)
}
