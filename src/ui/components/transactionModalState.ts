import { useState } from 'react'
import type { Transaction } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions, TransactionSeed } from '../actions'
import type { ToastApi } from '../hooks/useToast'
import { finalBudgetMonth } from '#src/engine/index.ts'
import { shortMonthFullYearLabel } from '#src/engine/dates.ts'

/** "Installment 21/24 · Last payment Nov 2026" for a plan-linked edit. */
export function installmentNote(
  editing: Transaction | null,
  model: ExpenseModel,
): string | undefined {
  if (!editing || editing.planId == null || editing.installmentIndex == null) return undefined
  const plan = model.lookup.installmentPlan(editing.planId)
  if (!plan) return undefined
  return `Installment ${editing.installmentIndex}/${plan.totalCount} · Last payment ${shortMonthFullYearLabel(finalBudgetMonth(plan))}`
}

export function titleFor(
  editing: Transaction | null,
  mode: 'single' | 'batch',
  formView: 'fields' | 'installment',
  /** True for a captured payment, whose form is where it is looked over before it is added. */
  reviewing = false,
): string {
  if (mode === 'batch') return 'Add multiple transactions'
  if (formView === 'installment') return 'Installment plan'
  if (editing) return 'Edit transaction'
  return reviewing ? 'Review payment' : 'New transaction'
}

/** Guards a modal's close against silently discarding unsaved input: closing
 * while `isDirty` shows a confirm sheet instead of closing immediately. */
export function useCloseGuard(
  isDirty: boolean,
  onClose: () => void,
) {
  const [confirming, setConfirming] = useState(false)
  const requestClose = () => {
    if (isDirty) {
      setConfirming(true)
      return
    }
    onClose()
  }
  const cancel = () => setConfirming(false)
  return { confirming, requestClose, cancel, modalOnClose: confirming ? cancel : requestClose }
}

/** The unsaved-work state of both forms, and the confirm that guards closing over it. */
export function useDraftGuards(onClose: () => void) {
  // Both forms stay mounted (see the `hidden` props in TransactionModal) so going to
  // "Add multiple" and Back again never loses what's already typed on either
  // side — each keeps its own state alive while hidden.
  const [singleDirty, setSingleDirty] = useState(false)
  const [batchDirty, setBatchDirty] = useState(false)
  // The batch form saved while the single form still holds an unsaved draft.
  const [discardingOther, setDiscardingOther] = useState(false)
  // Receipts stranded on a row that did save. Not "unsaved changes".
  const [stranded, setStranded] = useState(0)
  // What each form has sent and does not know the end of, by the form's name, in words. It may be saved already.
  const [unsureOf, setUnsureOf] = useState<ReadonlyMap<string, string>>(new Map())
  const setUnsure = (
    form: string,
    what: string | null,
  ) =>
    setUnsureOf((was) => {
      if ((was.get(form) ?? null) === what) return was
      const next = new Map([...was].filter(([name]) => name !== form))
      return what === null ? next : next.set(form, what)
    })
  // Either side counts, not just the currently visible one: closing from an
  // empty batch form would otherwise silently drop a still-hidden, filled-in
  // single-transaction draft (and vice versa).
  const anyDirty = singleDirty || batchDirty || unsureOf.size > 0
  const { confirming, cancel, modalOnClose } = useCloseGuard(anyDirty, onClose)

  /**
   * The batch form finished. The single form stays mounted behind it and keeps
   * its own draft — staged receipts included — so this cannot just close.
   */
  const closeFromBatch = () => {
    if (singleDirty) setDiscardingOther(true)
    else onClose()
  }
  return {
    /** What may be saved already, in words, or null. */
    unsure: unsureOf.size > 0 ? [...unsureOf.values()].join(', ') : null,
    setUnsure,
    setSingleDirty,
    setBatchDirty,
    discardingOther,
    setDiscardingOther,
    stranded,
    setStranded,
    confirming,
    cancel,
    modalOnClose,
    closeFromBatch,
  }
}

/** Which form is showing, which step the single form is on, and whether the batch form exists at all. */
export function useModalModes(
  editing: Transaction | null,
  seed: TransactionSeed | undefined,
) {
  const [mode, setMode] = useState<'single' | 'batch'>('single')
  const [formView, setFormView] = useState<'fields' | 'installment'>('fields')
  // Batch mode only makes sense for a from-scratch add: a seed (duplicate,
  // "add expense in this category" shortcut, etc.) is a request to prefill one
  // specific transaction, which BatchTransactionForm has no way to honor.
  const canBatch = editing == null && seed == null
  return { mode, setMode, formView, setFormView, canBatch }
}

/** Deletes a transaction and says so; a failure goes to whoever called. */
export function deleteWithToast(
  actions: ExpenseActions,
  showToast: ToastApi['showToast'],
) {
  return async (id: number) => {
    await actions.deleteTransaction(id)
    showToast('Transaction deleted', 'success')
  }
}
