import { useEffect, useRef, useState } from 'react'
import type { Transaction } from '#src/types.ts'
import { ApiError } from '#src/data/apiClient.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import type { MoneyFormat } from '#src/engine/money.ts'
import { revokeStaged, type PendingReceipt } from '#src/data/pendingReceipts.ts'
import type { ToastApi } from '../hooks/useToast'
import type { ExpenseActions, TransactionSeed } from '../actions'
import type { FormFields } from './transactionFormState'
import type { InstallmentDraft, InstallmentIntent } from './installmentIntent'
import {
  flushPending,
  initialLabelIds,
  saveLabelsIfChanged,
  savedOrEditing,
  toInput,
  uploadFailureMessage,
  validateForm,
} from './transactionFormSupport'
import { saveProblem } from '../saveProblem'
import { useSent, type Sent } from './useSent'

export interface SaveArgs {
  editing: Transaction | null
  /** `editing`, or what it is by now, and how to ask for that (`useSavedPayment`). */
  saved: { payment: Transaction | null; outOfDate: () => void }
  seed?: TransactionSeed | undefined
  form: FormFields
  draft: InstallmentDraft
  format: MoneyFormat
  showToast: ToastApi['showToast']
  actions?: ExpenseActions | undefined
  onSubmit: (
    input: NewTransaction,
    id?: number,
    intent?: InstallmentIntent,
  ) => Promise<Transaction | null>
  onClose: () => void
  onViewChange: (view: 'fields' | 'installment') => void
  /**
   * Shows what was sent, which may be saved: no answer came. The fields were off meanwhile, but a flag that was being
   * made when the form was sent is put in it when it is ready.
   */
  showSent: (sent: { form: FormFields; draft: InstallmentDraft }) => void
  /** Asked once the form is valid, before anything is stored: true when it opened a question and the save must wait. */
  askFirst?: (() => boolean) | undefined
}

export interface SaveFlow {
  busy: boolean
  pendingFiles: PendingReceipt[]
  setPendingFiles: (files: PendingReceipt[]) => void
  savedId: number | null
  uploading: { done: number; total: number } | null
  err: string | null
  /** What was sent got no answer, so the form shows that, can only send it again, and has its fields off (`useSent`). */
  unanswered: boolean
  /** What may be saved without the form knowing, in words, or null: it was sent and no answer has come. */
  unsure: string | null
  /** `confirmed` once the person has answered the question `askFirst` opened. */
  submit: (confirmed?: boolean) => Promise<void>
}

/** A new plan for a saved payment says which plan the form showed it on, so that one put there since is not lost. */
const withSeenPlan = (
  intent: InstallmentIntent | undefined,
  payment: Transaction | null,
): InstallmentIntent | undefined =>
  intent?.kind === 'new' && payment?.planId != null ? { ...intent, seenPlanId: payment.planId } : intent

/** Whether a new plan may have been refused because the payment is on another plan than the form showed. */
const onAnotherPlan = (
  error: unknown,
  { intent }: Sent,
) => intent?.kind === 'new' && error instanceof ApiError && error.status === 409

/** What the form asks for now, or null while it is not valid or a question is open. */
function askedOf(
  { editing, saved, form, draft, format, onViewChange, askFirst }: SaveArgs,
  savedId: number | null,
  setErr: (message: string) => void,
  confirmed: boolean | undefined,
): Sent | null {
  const valid = validateForm(form, draft, format, setErr, onViewChange)
  if (!valid) return null
  // A retry after a partial save stores a row that is already there, and was asked about on the first press.
  if (!confirmed && savedId == null && askFirst?.() === true) return null
  return {
    input: toInput(form, valid.cents, editing),
    // `savedId` means a previous press created the row and only its receipts
    // failed. Send that id so this becomes an update: going through the create
    // path again would make a second transaction, and skipping onSubmit
    // entirely would silently discard any field the user corrected meanwhile.
    id: savedId ?? editing?.id,
    // The plan intent was already applied on the first press; re-sending it
    // would create a second installment plan alongside the first.
    intent: savedId != null ? undefined : withSeenPlan(valid.intent, saved.payment),
    form,
    draft,
  }
}

/** The save button's whole round trip: validate, store the row, labels, then receipts. */
export function useTransactionSave(args: SaveArgs): SaveFlow {
  const { editing, form, showToast, actions, onSubmit, onClose } = args
  const [busy, setBusy] = useState(false)
  // Owned here, not in ReceiptStrip: the id these upload against is only known
  // in `submit` below, and there is no channel back up from the strip.
  const [pendingFiles, setPendingFiles] = useState<PendingReceipt[]>([])
  // Set once a create succeeds but its uploads did not, so the strip can switch
  // to live mode and the user retries in place instead of hunting for the row.
  const [savedId, setSavedId] = useState<number | null>(null)
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const sent = useSent(args)
  /**
   * The label set actually confirmed on the server for this session, advanced after
   * each successful save rather than read from `editing?.labelIds` directly. `editing`
   * itself never changes while the form is open (see ExpensesApp's `modal.txn`), so once
   * a "Save and retry" round trips one save, comparing the next press against the
   * original `editing.labelIds` compares against a value the server has already moved
   * past — a second edit made only to the labels, right before that retry, then reads as
   * "unchanged" and never reaches setTransactionLabels at all.
   */
  const lastSavedLabelIds = useRef(initialLabelIds(editing))

  /** Everything after the row itself is stored. Never re-creates the row. */
  const afterSave = async (id: number | null) => {
    const { failed, reason } =
      id == null ? { failed: pendingFiles, reason: null } : await flushPending(actions, setUploading, id, pendingFiles)
    setPendingFiles(failed)
    if (failed.length === 0) {
      showToast(savedOrEditing(editing, savedId), 'success')
      onClose()
      return
    }
    // The transaction is saved; only its receipts are not. Staying open with the
    // strip pointed at the new id lets the user retry in place rather than
    // hunting for the row — and a toast could not carry this, since the one
    // toast slot holds a message for 2.5s and the next replaces it.
    if (id != null) setSavedId(id)
    setErr(uploadFailureMessage(failed.length, reason))
    setBusy(false)
  }

  const submit = async (confirmed?: boolean) => {
    // The very same request, never the form as it is now: a changed one is another payment (`pressed`).
    const asked = sent.unanswered ?? askedOf(args, savedId, setErr, confirmed)
    if (!asked) return
    setBusy(true)
    setErr(null)
    sent.sending(asked)
    try {
      const saved = await onSubmit(asked.input, asked.id, asked.intent)
      sent.answered()
      const savedTxnId = saved?.id ?? asked.id ?? null
      const labelsError = await saveLabelsIfChanged(
        actions,
        savedTxnId,
        form.labelIds,
        lastSavedLabelIds.current,
        (saved) => void (lastSavedLabelIds.current = saved),
      )
      await afterSave(savedTxnId)
      // After afterSave's own toast, not before: the toast has one slot, and the
      // transaction-saved message would otherwise overwrite this one immediately.
      if (labelsError) showToast(`Transaction saved, but labels were not: ${labelsError}`, 'error')
    } catch (e) {
      setBusy(false)
      if (onAnotherPlan(e, asked)) args.saved.outOfDate()
      if (sent.failed(e, asked)) args.showSent(asked)
      else setErr(saveProblem(e, 'Could not save'))
    }
  }

  return {
    busy,
    pendingFiles,
    setPendingFiles,
    savedId,
    uploading,
    err: err ?? sent.said,
    unanswered: sent.unanswered !== null,
    unsure: sent.unsure,
    submit,
  }
}

/**
 * Reports whether the form has moved off its opening state, and how many receipts
 * are at risk after a partial save, to the caller guarding the close.
 */
export function useDirtyReporting(
  form: FormFields,
  draft: InstallmentDraft,
  pendingFiles: PendingReceipt[],
  savedId: number | null,
  onDirtyChange: ((dirty: boolean) => void) | undefined,
  onPartialSaveChange: ((strandedReceipts: number) => void) | undefined,
): void {
  // Ref, not state: only ever needs its first-render value, and re-rendering to
  // update it would be pointless — nothing should ever change what "opening state" means.
  const initialSnapshot = useRef({ form, draft })
  useEffect(() => {
    const dirty =
      JSON.stringify(form) !== JSON.stringify(initialSnapshot.current.form) ||
      JSON.stringify(draft) !== JSON.stringify(initialSnapshot.current.draft)
    // Staged receipts count as unsaved input. Without them, attaching three
    // photos and changing nothing else left `dirty` false, so closing skipped
    // the confirm sheet and dropped them silently.
    onDirtyChange?.(dirty || pendingFiles.length > 0)
    // Distinct from dirty: past a partial save the transaction is safe and only
    // the receipts are at risk, which needs different words on the way out.
    onPartialSaveChange?.(savedId != null ? pendingFiles.length : 0)
    // onDirtyChange intentionally omitted: callers pass a state setter inline, which
    // would otherwise re-run this on every parent render regardless of form/draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, draft, pendingFiles, savedId])
}

/** Releases the staged receipt blobs once, when the form goes away. */
export function useRevokeStagedOnUnmount(pendingFiles: PendingReceipt[]): void {
  // Mirrored into a ref so the unmount cleanup can release the staged blobs
  // without listing `pendingFiles` as a dependency — which would revoke them on
  // every change instead of once at the end. Assigned in an effect, not render.
  const stagedRef = useRef<PendingReceipt[]>([])
  useEffect(() => {
    stagedRef.current = pendingFiles
  }, [pendingFiles])
  useEffect(() => {
    return () => revokeStaged(stagedRef.current)
  }, [])
}

/** Tells the caller what may be saved without the form knowing, in words, until the form knows or goes. */
export function useUnsureReporting(
  unsure: string | null,
  onUnsureChange: ((what: string | null) => void) | undefined,
): void {
  useEffect(() => {
    onUnsureChange?.(unsure)
    return () => onUnsureChange?.(null)
    // As for useDirtyReporting: callers pass a setter inline, so only a change of `unsure` is news.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsure])
}

/** Tells the caller while a save is under way, from the press until it and its receipts have landed or failed. */
export function useBusyReporting(
  busy: boolean,
  onBusyChange: ((busy: boolean) => void) | undefined,
): void {
  useEffect(() => {
    onBusyChange?.(busy)
    // As for useDirtyReporting: callers pass a setter inline, so only a change of `busy` is news.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy])
}
