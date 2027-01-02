import { useState, type Dispatch, type SetStateAction } from 'react'
import type { Transaction } from '#src/types.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { parseMoneyToCents } from '#src/engine/money.ts'
import { useToast } from '../hooks/useToast'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions } from '../actions'
import type { TransactionSeed } from '../actions'
import { initialFields, type FormFields } from './transactionFormState'
import { type InstallmentDraft, type InstallmentIntent } from './installmentIntent'
import { initialDraft } from './transactionFormSupport'
import {
  useBusyReporting,
  useDirtyReporting,
  useRevokeStagedOnUnmount,
  useTransactionSave,
  useUnsureReporting,
} from './useTransactionSave'
import { AsSent } from './AsSent'
import { FormActions, FormBody, FormError } from './TransactionFormParts'
import { useBudgetMonthRule } from './budgetMonthRule'
import { FarMonthConfirm } from './FarMonthConfirm'
import { useFarMonthAsk } from './useFarMonthAsk'
import { useSavedPayment } from './useSavedPayment'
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
  /** Told what may be saved without the form knowing, in words, and null once there is nothing. */
  onUnsureChange?: ((what: string | null) => void) | undefined
  /** The way out while what was sent has had no answer, which asks first. */
  onLeaveUnanswered?: (() => void) | undefined
  /** Passed through to the receipts strip; absent in read-only sessions. */
  actions?: ExpenseActions | undefined
  view: 'fields' | 'installment'
  onViewChange: (view: 'fields' | 'installment') => void
}

/** Sets one field of a form's state. */
const setterOf =
  <T,>(setAll: Dispatch<SetStateAction<T>>) =>
  <K extends keyof T>(
    key: K,
    value: T[K],
  ) =>
    setAll((all) => ({ ...all, [key]: value }))

/** What the form tells the sheet around it. */
function useReports(
  props: FormProps,
  save: ReturnType<typeof useTransactionSave>,
  form: FormFields,
  draft: InstallmentDraft,
) {
  useDirtyReporting(form, draft, save.pendingFiles, save.savedId, props.onDirtyChange, props.onPartialSaveChange)
  useRevokeStagedOnUnmount(save.pendingFiles)
  useBusyReporting(save.busy, props.onBusyChange)
  useUnsureReporting(save.unsure, props.onUnsureChange)
}

export function TransactionForm(props: FormProps) {
  const { model, editing, seed, view, onViewChange, hidden } = props
  const format = useMoneyFormat()
  const { showToast } = useToast()
  const [form, setForm] = useState<FormFields>(() => initialFields(editing, model, format, seed))
  const [draft, setDraft] = useState<InstallmentDraft>(() => initialDraft(editing, model, seed))
  const month = useBudgetMonthRule(model, editing, seed, form, setForm)
  const far = useFarMonthAsk(model, form, editing, seed, props.onTrapPausedChange)
  const saved = useSavedPayment(model, editing)
  const save = useTransactionSave({
    ...props,
    ...{ saved, form, draft, format, showToast, askFirst: far.ask },
    showSent: (sent) => {
      setForm(sent.form)
      setDraft(sent.draft)
      onViewChange('fields')
    },
  })
  useReports(props, save, form, draft)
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
      <AsSent when={save.busy || save.unanswered}>
        <FormBody
          {...{ view, model, editing: saved.payment, form, setForm, draft }}
          set={setterOf(setForm)}
          setDraftField={setterOf(setDraft)}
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
      </AsSent>
      {seed?.queue ? null : <FormError message={view === 'fields' ? save.err : null} />}
      <FormActions
        {...props}
        err={save.err}
        busy={save.busy}
        unanswered={save.unanswered}
        uploading={save.uploading}
        retrying={save.savedId != null}
      />
      <FarMonthConfirm far={far} onSave={() => void save.submit(true)} />
    </form>
  )
}
