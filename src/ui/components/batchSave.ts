import type { Dispatch, SetStateAction } from 'react'
import type { MoneyFormat } from '#src/engine/money.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { pressed } from '#src/data/press.ts'
import type { ToastApi } from '../hooks/useToast'
import type { ExpenseActions } from '../actions'
import type { ExpenseModel } from '../expenseModel'
import { buildBatchTransactions, type DateBatchDraft } from './batchTransactionIntent'
import { suggestBudgetMonth } from './transactionFormState'

export const rowElementId = (rowId: string) => `batch-row-${rowId}`

interface SaveBatchArgs {
  batches: DateBatchDraft[]
  format: MoneyFormat
  model: ExpenseModel
  flagId: number | null
  investmentCategoryId: number | null
  actions: ExpenseActions
  /** The rows of a press that got no answer: this one sends those, and nothing else (`pressed`). */
  unanswered: NewTransaction[] | null
  /** Told the rows being sent, and null once it is known how that ended. */
  onSent: (rows: NewTransaction[] | null) => void
  setErrors: Dispatch<SetStateAction<Record<string, string>>>
  setBusy: (busy: boolean) => void
  showToast: ToastApi['showToast']
  onClose: () => void
}

export async function saveBatch({
  batches,
  format,
  model,
  flagId,
  investmentCategoryId,
  actions,
  unanswered,
  onSent,
  setErrors,
  setBusy,
  showToast,
  onClose,
}: SaveBatchArgs) {
  const result = unanswered
    ? { ok: true as const, transactions: unanswered }
    : buildBatchTransactions(batches, format, (date) => suggestBudgetMonth(model, date), flagId, investmentCategoryId)
  if (!result.ok) {
    setErrors(result.errors)
    const firstErrorRowId = Object.keys(result.errors)[0]
    if (firstErrorRowId) {
      document.getElementById(rowElementId(firstErrorRowId))?.scrollIntoView({ behavior: 'auto', block: 'center' })
    } else {
      showToast('Add at least one transaction', 'error')
    }
    return
  }
  setErrors({})
  setBusy(true)
  const rows = result.transactions
  onSent(rows)
  try {
    await pressed(rows, (press) => press.step('rows', (key) => actions.createTransactions(rows, key)))
    onSent(null)
    showToast(`Added ${rows.length} transaction${rows.length === 1 ? '' : 's'}`, 'success')
    onClose()
  } catch (e) {
    // The form says it itself, for as long as it is so.
    if (e instanceof MaybeSavedError) return
    onSent(null)
    showToast(e instanceof Error ? e.message : 'Could not save', 'error')
  } finally {
    setBusy(false)
  }
}
