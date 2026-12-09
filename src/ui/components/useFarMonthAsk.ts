import { useState } from 'react'
import { defaultBudgetMonth } from '#src/engine/dates.ts'
import type { Transaction } from '#src/types.ts'
import type { TransactionSeed } from '../actions'
import type { ExpenseModel } from '../useExpenseData'
import { farQuestion, saveQuestion, type FarQuestion } from './farMonth'
import { todayIso, type FormFields } from './transactionFormState'

export interface FarMonthAsk {
  question: FarQuestion | null
  /** Opens the question when the row is far from this month; false when the save can go ahead. */
  ask: () => boolean
  close: () => void
}

/**
 * The "are you sure?" before a save lands far from this month. Keeps the date and budget month the form opened with,
 * since a save that leaves both where they were does not ask (see `saveQuestion`).
 */
export function useFarMonthAsk(
  model: ExpenseModel,
  form: FormFields,
  editing: Transaction | null,
  seed: TransactionSeed | undefined,
  onTrapPausedChange: ((paused: boolean) => void) | undefined,
): FarMonthAsk {
  const [opening] = useState(() => ({ date: form.date, budgetMonth: form.budgetMonth }))
  const [question, setQuestion] = useState<FarQuestion | null>(null)
  const show = (next: FarQuestion | null) => {
    setQuestion(next)
    onTrapPausedChange?.(next !== null)
  }
  return {
    question,
    ask: () => {
      const rolloverDay = model.dataset.settings.budgetRolloverDay
      const current = defaultBudgetMonth(todayIso(), rolloverDay)
      const chosen = editing !== null || seed?.budgetMonthFixed === true
      const opened = {
        copied: seed?.copied === true,
        inFarMonth: chosen && farQuestion(opening, current, rolloverDay) !== null,
      }
      const next = saveQuestion(form, opening, opened, current, rolloverDay)
      if (next) show(next)
      return next !== null
    },
    close: () => show(null),
  }
}
