import type { Transaction } from '#src/types.ts'
import type { PendingReceipt } from '#src/data/pendingReceipts.ts'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions, TransactionSeed } from '../actions'
import { SaveButtons } from './TransactionSaveButtons'
import { SeedEnding } from './SeedAddons'
import { Fields } from './TransactionFieldsForm'
import { isWithdrawal } from './transactionTypes'
import { installmentControl } from './installmentControl'
import { InstallmentStep } from './InstallmentStep'
import { acceptDescriptionSuggestion } from './transactionFormActions'
import type { FormFields, Setter } from './transactionFormState'
import type { InstallmentDraft } from './installmentIntent'
import type { BudgetMonthRule } from './budgetMonthRule'
import { useRef, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { usePinnedFoot } from '../hooks/usePinnedFoot'
import { DeleteQuestion } from './DeleteTransactionConfirm'
import { useConfirmedDelete } from './useConfirmedDelete'
import styles from './TransactionForm.module.css'

export function FormError({ message }: { message: string | null }) {
  return message ? (
    <p className={styles.error} role="alert">
      {message}
    </p>
  ) : null
}

/** The row the buttons sit in, pinned to the foot of the sheet with room kept for it there (`usePinnedFoot`). */
function ActionsBar({ pinned, children }: { pinned: boolean; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  usePinnedFoot(bar, pinned)
  return (
    <div
      ref={bar}
      className={pinned ? `${styles.actions} ${styles.pinned}` : styles.actions}
      data-pinned-foot={pinned ? '' : undefined}
    >
      {children}
    </div>
  )
}

/**
 * The form's buttons. For a captured payment (`queue`) they are a bar that stays in view while the form scrolls under
 * it, since the blocks above its fields push the end of the form off the screen, and "Don't add" is nowhere else. The
 * form's error is said in that bar too, where it is seen. The ordinary add and edit forms end with their buttons.
 */
export function FormActions({
  view,
  editing,
  busy,
  uploading,
  retrying,
  unanswered,
  onLeaveUnanswered,
  queue,
  err,
  onDelete,
  onDuplicate,
  onClose,
  onTrapPausedChange,
  model,
}: {
  view: 'fields' | 'installment'
  editing: Transaction | null
  busy: boolean
  uploading: { done: number; total: number } | null
  retrying: boolean
  /** What was sent got no answer, so it can be sent again or left, and nothing else (`useSent`). */
  unanswered: boolean
  onLeaveUnanswered?: (() => void) | undefined
  queue?: { left: number; onSkip: () => void } | undefined
  err: string | null
  onDelete?: ((id: number) => Promise<void>) | undefined
  onDuplicate?: ((txn: Transaction) => void) | undefined
  onClose: () => void
  onTrapPausedChange?: ((paused: boolean) => void) | undefined
  model: ExpenseModel
}) {
  const del = useConfirmedDelete(editing, onDelete, onClose, onTrapPausedChange)
  // Nothing else may act on a row that is being deleted.
  const held = busy || del.deleting || unanswered
  return (
    <ActionsBar pinned={queue !== undefined}>
      {queue && view === 'fields' ? <FormError message={err} /> : null}
      {view === 'fields' && editing && onDelete && (
        <button type="button" className={styles.delete} disabled={held} onClick={() => del.ask(true)}>
          Delete
        </button>
      )}
      <DeleteQuestion del={del} txn={editing} lookup={model.lookup} />
      {view === 'fields' && editing && onDuplicate && (
        <button type="button" className={styles.secondary} disabled={held} onClick={() => onDuplicate(editing)}>
          Duplicate
        </button>
      )}
      <SaveButtons
        {...{ view, queue, busy, uploading, editing, retrying, unanswered, onLeaveUnanswered }}
        deleting={del.deleting}
      />
    </ActionsBar>
  )
}

interface FormBodyProps {
  view: 'fields' | 'installment'
  model: ExpenseModel
  editing: Transaction | null
  form: FormFields
  set: Setter
  setForm: Dispatch<SetStateAction<FormFields>>
  draft: InstallmentDraft
  setDraftField: <K extends keyof InstallmentDraft>(
    key: K,
    value: InstallmentDraft[K],
  ) => void
  err: string | null
  amountCents: number
  onTrapPausedChange: ((paused: boolean) => void) | undefined
  actions: ExpenseActions | undefined
  receiptTargetId: number | null
  pendingFiles: PendingReceipt[]
  onPendingChange: (files: PendingReceipt[]) => void
  onViewChange: (view: 'fields' | 'installment') => void
  seed: TransactionSeed | undefined
  onLeave?: ((following: TransactionSeed | undefined) => void) | undefined
  month: BudgetMonthRule
}

/** The installment step, or the fields with the installment chip and any error. */
export function FormBody(p: FormBodyProps) {
  if (p.view === 'installment') {
    return (
      <InstallmentStep
        model={p.model}
        editing={p.editing}
        draft={p.draft}
        set={p.setDraftField}
        error={p.err}
        amountCents={p.amountCents}
        budgetMonth={p.form.budgetMonth}
      />
    )
  }
  const installment = installmentControl({
    draft: p.draft,
    editing: p.editing,
    model: p.model,
    onOpen: () => p.onViewChange('installment'),
    withdrawal: isWithdrawal(p.form),
  })
  return (
    <>
      <Fields
        form={p.form}
        set={p.set}
        model={p.model}
        editing={p.editing}
        onAcceptSuggestion={(s) => acceptDescriptionSuggestion(s, p.model, p.setForm)}
        onTrapPausedChange={p.onTrapPausedChange}
        actions={p.actions}
        receiptTargetId={p.receiptTargetId}
        pendingFiles={p.pendingFiles}
        onPendingChange={p.onPendingChange}
        installmentChip={installment.chip}
        seed={p.seed}
        onLeave={p.onLeave}
        month={p.month}
      />
      {installment.bar}
      <SeedEnding seed={p.seed} onLeave={p.onLeave} />
    </>
  )
}
