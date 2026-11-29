import type { Dispatch, SetStateAction } from 'react'
import { applyDescriptionSuggestion } from '#src/data/applyDescriptionSuggestion.ts'
import type { DescriptionSuggestion } from '#src/data/descriptionIndex.ts'
import type { ExpenseModel } from '../useExpenseData'
import type { FormFields } from './transactionFormState'

export function acceptDescriptionSuggestion(
  suggestion: DescriptionSuggestion,
  model: ExpenseModel,
  setForm: Dispatch<SetStateAction<FormFields>>,
) {
  setForm((f) => {
    const patch = applyDescriptionSuggestion(suggestion, model.dataset, {
      categoryId: f.categoryId,
      accountId: f.accountId,
    })
    return { ...f, ...patch }
  })
}
