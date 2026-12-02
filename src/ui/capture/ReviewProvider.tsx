import { useCallback, useMemo, useState, type ReactNode } from 'react'
import type { PossibleMatch } from '#src/data/recommendationsApi.ts'
import type { ExpenseActions, TransactionSeed } from '../actions'
import type { ExpenseModel } from '../useExpenseData'
import { ReviewContext, type ReviewCore } from './reviewContext'
import { useAppBadge } from './useAppBadge'
import { useRecommendationList } from './useRecommendationList'
import { useHoldReloads, useReloadOnReturn } from './useReloadOnReturn'
import { useReloadOnWorkerMessage } from './useReloadOnWorkerMessage'
import { useReviewDecisions } from './useReviewDecisions'

/**
 * Reads the payments waiting for a look and holds what the person decides about them
 * for the undo window. What a payment becomes is worked out where it is shown (`useReviewApi`).
 */
export function ReviewProvider({
  model,
  actions,
  formOpen = false,
  children,
}: {
  model: ExpenseModel
  actions: ExpenseActions | undefined
  /** The add form is open, so the list is not read again until it closes. */
  formOpen?: boolean
  children: ReactNode
}) {
  const list = useRecommendationList()
  useReloadOnReturn()
  useHoldReloads(formOpen)
  useReloadOnWorkerMessage()
  // Matches the server found when a one-tap add was refused, until the next read brings its own.
  const [found, setFound] = useState<ReadonlyMap<string, PossibleMatch>>(new Map())
  const [seenLoads, setSeenLoads] = useState(list.loads)
  if (seenLoads !== list.loads) {
    setSeenLoads(list.loads)
    setFound(new Map())
  }
  const matched = useCallback(
    (id: string, match: PossibleMatch) => setFound((held) => new Map(held).set(id, match)),
    [],
  )
  const decisions = useReviewDecisions(list.remove, matched)
  const items = useMemo(
    () =>
      (list.items ?? []).map((r) => {
        const match = found.get(r.id)
        return match && !r.possibleMatch ? { ...r, possibleMatch: match } : r
      }),
    [list.items, found],
  )
  const count = Math.max(0, list.openCount - decisions.hidden.size)
  useAppBadge(list.items === null ? null : count, list.loads)
  const core: ReviewCore = {
    model,
    items: items.filter((r) => !decisions.hidden.has(r.id)),
    loads: list.loads,
    reading: list.reading,
    count,
    hasMore: list.hasMore,
    more: () => void list.more(),
    error: list.error,
    retry: list.retry,
    failures: decisions.failures,
    canWrite: actions !== undefined,
    decide: (...args) => actions && decisions.decide(...args),
    statementMarked: (statement) => actions?.statementMarked(statement),
    submit: actions?.submitRecommendation,
    openForm: (seed: TransactionSeed) => {
      decisions.flush()
      actions?.onAdd(seed)
    },
    formOpen,
  }
  return <ReviewContext.Provider value={core}>{children}</ReviewContext.Provider>
}
