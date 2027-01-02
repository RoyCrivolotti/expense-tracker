import { useState } from 'react'
import { offPlan } from '#src/domain/engine/paymentsOffPlans.ts'
import type { Transaction } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'

/**
 * The saved payment as the form takes it to be: as it was opened and, once a new plan for it was refused, as the page
 * has read it since. Not before the refusal, which is what tells the person that the payment was put on another plan.
 */
export function useSavedPayment(
  model: ExpenseModel,
  editing: Transaction | null,
): { payment: Transaction | null; outOfDate: () => void } {
  const [refused, setRefused] = useState(false)
  const outOfDate = () => setRefused(true)
  if (!refused || !editing) return { payment: editing, outOfDate }
  // The page holds every payment that is on a plan, so one it does not hold is on none.
  const now = model.dataset.transactions.find((t) => t.id === editing.id)
  return { payment: now ?? offPlan(editing), outOfDate }
}
