import { useState, type Dispatch, type SetStateAction } from 'react'
import type { Transaction } from '#src/types.ts'
import type { TransactionSeed } from '../actions'
import type { ExpenseModel } from '../useExpenseData'
import { suggestBudgetMonth, type FormFields, type Setter } from './transactionFormState'

/** What the date and budget month fields do when either is changed. */
export interface BudgetMonthRule {
  onDate: (date: string) => void
  onBudgetMonth: (month: string) => void
  /** The month a change of date has just moved the budget month to, for the note by the field; null when it has not. */
  moved: string | null
}

/**
 * Whether the budget month moves with the date when the form opens. An edit keeps the month it has, and so does a form
 * opened from somewhere that chose the month (`budgetMonthFixed`). Anything else follows the date until the budget
 * month is set by hand.
 */
export function followsDate(
  editing: Transaction | null,
  seed: TransactionSeed | undefined,
): boolean {
  return editing === null && seed?.budgetMonthFixed !== true
}

/**
 * Lives in the form itself rather than its fields, which unmount on the installment step: coming back from it must not
 * start the month following the date again.
 */
export function useBudgetMonthRule(
  model: ExpenseModel,
  editing: Transaction | null,
  seed: TransactionSeed | undefined,
  form: FormFields,
  setForm: Dispatch<SetStateAction<FormFields>>,
): BudgetMonthRule {
  const [follows, setFollows] = useState(() => followsDate(editing, seed))
  const [moved, setMoved] = useState<string | null>(null)
  return {
    onDate: (date) => {
      if (!follows) {
        setForm((f) => ({ ...f, date }))
        return
      }
      const budgetMonth = suggestBudgetMonth(model, date)
      setForm((f) => ({ ...f, date, budgetMonth }))
      if (budgetMonth !== form.budgetMonth) setMoved(budgetMonth)
    },
    onBudgetMonth: (month) => {
      // A picker that closes on the month it opened with has changed nothing, and must not stop the month following.
      if (month === form.budgetMonth) return
      setForm((f) => ({ ...f, budgetMonth: month }))
      setFollows(false)
      setMoved(null)
    },
    moved,
  }
}

/** Each field sets only itself: for the fields shown on their own, with no form around them to own the rule. */
export function plainMonthRule(set: Setter): BudgetMonthRule {
  return { onDate: (date) => set('date', date), onBudgetMonth: (month) => set('budgetMonth', month), moved: null }
}
