import type { TransactionSeed } from '../actions'
import type { MarkedSuggestion } from './useRecurringMarks'

/** Up to this many rows are all shown. Past it the card keeps `ROWS_KEPT` in view and folds the rest. */
export const ROWS_SHOWN_IN_FULL = 4
export const ROWS_KEPT = 3

/** What adding a charge opens: its's waiting bank push when one stands for it, so it is not added twice; else a new row. */
export function toSeed(s: MarkedSuggestion): TransactionSeed {
  if (s.mark?.push) return s.mark.push
  return {
    description: s.description,
    type: s.type,
    accountId: s.accountId,
    categoryId: s.categoryId,
    amountCents: s.amountCents,
    date: s.predictedDate,
    budgetMonth: s.filedUnder,
    budgetMonthFixed: true,
  }
}
