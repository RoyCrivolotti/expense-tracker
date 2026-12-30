import type { ReactNode } from 'react'
import { unansweredAdd, type RecommendationInfo } from '#src/data/recommendationsApi.ts'
import type { ExpenseActions, TransactionSeed } from '../actions'
import type { ExpenseModel } from '../expenseModel'
import { ReviewContext, type ReviewCore } from './reviewContext'
import { useAppBadge } from './useAppBadge'
import { useRecommendationList } from './useRecommendationList'
import { useHoldReloads, useReloadOnNewDay, useReloadOnReturn } from './useReloadOnReturn'
import { useReloadOnWorkerMessage } from './useReloadOnWorkerMessage'
import { useRefusedAdds } from './useRefusedAdds'
import { useReviewDecisions } from './useReviewDecisions'
import { countOn } from './reviewToday'
import { useLocalToday } from './useLocalToday'

/** The payment with what was sent to add it, when no answer has come to that. */
function withSent(rec: RecommendationInfo): RecommendationInfo {
  const sent = unansweredAdd(rec.id)
  return sent ? { ...rec, sent } : rec
}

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
  const today = useLocalToday()
  useReloadOnReturn()
  useReloadOnNewDay(today)
  useHoldReloads(formOpen)
  useReloadOnWorkerMessage()
  const { items, refused } = useRefusedAdds(list.items, list.loads)
  const decisions = useReviewDecisions(list.remove, refused)
  // Worked out again when the day changes, so a payment announced for today counts from midnight without a new read.
  const count = countOn({ count: list.dueCount, day: list.dueDay }, list.items ?? [], decisions.hidden, today)
  useAppBadge(list.items === null ? null : count, list.loads)
  const core: ReviewCore = {
    model,
    items: items.filter((r) => !decisions.hidden.has(r.id)).map(withSent),
    loads: list.loads,
    reading: list.reading,
    count,
    today,
    listed: Math.max(0, list.openCount - decisions.hidden.size),
    hasMore: list.hasMore,
    more: () => void list.more(),
    error: list.error,
    retry: list.retry,
    failures: decisions.failures,
    canWrite: actions !== undefined,
    decide: (...args) => actions && decisions.decide(...args),
    statementMarked: (statement) => actions?.statementMarked(statement),
    submit: actions?.submitRecommendation,
    flush: decisions.flush,
    refused,
    openForm: (seed: TransactionSeed) => {
      void decisions.flush()
      actions?.onAdd(seed)
    },
    formOpen,
  }
  return <ReviewContext.Provider value={core}>{children}</ReviewContext.Provider>
}
