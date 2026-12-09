import { useState } from 'react'
import type { Transaction } from '#src/types.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { parseMoneyToCents } from '#src/engine/money.ts'
import { useToast } from '../hooks/useToast'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import type { ExpenseModel } from '../useExpenseData'
import type { ExpenseActions } from '../actions'
import type { TransactionSeed } from '../actions'
import { initialFields, type FormFields, type Setter } from './transactionFormState'
import { type InstallmentDraft, type InstallmentIntent } from './installmentIntent'
import { initialDraft } from './transactionFormSupport'
import { useBusyReporting, useDirtyReporting, useRevokeStagedOnUnmount, useTransactionSave } from './useTransactionSave'
import { FormActions, FormBody } from './TransactionFormParts'
import { useBudgetMonthRule } from './budgetMonthRule'
import { FarMonthConfirm } from './FarMonthConfirm'
import { useFarMonthAsk } from './useFarMonthAsk'
import styles from './TransactionForm.module.css'

interface FormProps {
  model: ExpenseModel
  editing: Transaction | null
  seed?: TransactionSeed | undefined
  /** A typed row the server says looks like this payment: the form offers to link it or add anyway. */
  /** Resolves with the stored row on create, null on update (the id was known). */
  onSubmit: (
    input: NewTransaction,
    id?: number,
    intent?: InstallmentIntent,
  ) => Promise<Transaction | null>
  onDelete?: ((id: number) => Promise<void>) | undefined
  onDuplicate?: ((txn: Transaction) => void) | undefined
  onClose: () => void
  /**
   * Set when this form is one of a queue of captured payments. `onLeave` moves on to the payment a decision taken in
   * the form handed back, or closes the form when there is none.
   */
  queue?: { left: number; onSkip: () => void; onLeave?: (following: TransactionSeed | undefined) => void } | undefined
  /** Kept mounted but visually hidden (e.g. while the batch-entry tab is active),
   * so its own state survives switching back rather than losing what was typed. */
  hidden?: boolean
  /** Reports whether the form has diverged from its opening state, so a caller
   * can warn before discarding it (e.g. closing the modal without saving). */
  onDirtyChange?: (dirty: boolean) => void
  /**
   * How many receipts are stranded on an already-saved row (0 when none).
   * Lets the close guard say what is actually at risk: after a partial save the
   * transaction is safe, so "you'll lose what you've entered" is both wrong and
   * frightening in the wrong direction.
   */
  onPartialSaveChange?: (strandedReceipts: number) => void
  /** Raised while a portalled popover owns focus, so the Modal pauses its trap. */
  onTrapPausedChange?: ((paused: boolean) => void) | undefined
  /** Raised from the press of the save button until the save and its receipts have landed or failed. */
  onBusyChange?: ((busy: boolean) => void) | undefined
  /** Passed through to the receipts strip; absent in read-only sessions. */
  actions?: ExpenseActions | undefined
  view: 'fields' | 'installment'
  onViewChange: (view: 'fields' | 'installment') => void
}

export function TransactionForm(props: FormProps) {
  const { model, editing, seed, view, onViewChange, hidden } = props
  const format = useMoneyFormat()
  const { showToast } = useToast()
  const [form, setForm] = useState<FormFields>(() => initialFields(editing, model, format, seed))
  const [draft, setDraft] = useState<InstallmentDraft>(() => initialDraft(editing, model, seed))
  const month = useBudgetMonthRule(model, editing, seed, form, setForm)
  const far = useFarMonthAsk(model, form, editing, seed, props.onTrapPausedChange)
  const save = useTransactionSave({ ...props, form, draft, format, showToast, askFirst: far.ask })
  useDirtyReporting(form, draft, save.pendingFiles, save.savedId, props.onDirtyChange, props.onPartialSaveChange)
  useRevokeStagedOnUnmount(save.pendingFiles)
  useBusyReporting(save.busy, props.onBusyChange)

  const set: Setter = (
    key,
    value,
  ) => setForm((f) => ({ ...f, [key]: value }))
  const setDraftField: <K extends keyof InstallmentDraft>(
    key: K,
    value: InstallmentDraft[K],
  ) => void = (
    key,
    value,
  ) => setDraft((d) => ({ ...d, [key]: value }))

  return (
    <form
      className={styles.form}
      hidden={hidden}
      onSubmit={(e) => {
        e.preventDefault()
        // Enter in a field while a save or its question is under way starts nothing more.
        if (save.busy || far.question) return
        void save.submit()
      }}
    >
      <FormBody
        {...{ view, model, editing, form, set, setForm, draft, setDraftField }}
        err={save.err}
        amountCents={Math.abs(parseMoneyToCents(form.amount, format) || 0)}
        onTrapPausedChange={props.onTrapPausedChange}
        actions={props.actions}
        onViewChange={onViewChange}
        receiptTargetId={editing?.id ?? save.savedId}
        pendingFiles={save.pendingFiles}
        onPendingChange={save.setPendingFiles}
        seed={seed}
        onLeave={props.queue?.onLeave}
        month={month}
      />
      <FormActions
        {...props}
        err={save.err}
        busy={save.busy}
        uploading={save.uploading}
        retrying={save.savedId != null}
      />
      <FarMonthConfirm far={far} onSave={() => void save.submit(true)} />
    </form>
  )
}
