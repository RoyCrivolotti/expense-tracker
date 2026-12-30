import { EXIT_MS } from '../hooks/motion'
import { leaveUnanswered } from '../unanswered'
import { ConfirmSheet } from './ConfirmSheet'
import { Presence } from './Presence'
import type { useDraftGuards } from './transactionModalState'
import formStyles from './TransactionForm.module.css'
import styles from './TransactionModal.module.css'

/**
 * The way into adding several payments at once. A button rather than one half of a toggle: adding one is what the sheet
 * is for, so it needs no button of its own, and the header's Back arrow is the way back from the batch form.
 */
export function AddMultipleButton({ onClick }: { onClick: () => void }) {
  return (
    <div className={styles.addMultiple}>
      <button type="button" className={`${formStyles.secondary} tapActive`} onClick={onClick}>
        Add multiple
      </button>
    </div>
  )
}

/**
 * Closing with work at risk. Which work depends on whether the row saved: past a
 * partial save the transaction is safe and only its receipts are stranded, so
 * "you'll lose what you've entered" is both wrong and frightening about the
 * wrong thing.
 */
function CloseConfirm({
  stranded,
  unsure,
  onConfirm,
  onCancel,
}: {
  stranded: number
  /** What may be saved already, since it was sent and has had no answer. */
  unsure: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  if (unsure !== null)
    return <ConfirmSheet {...leaveUnanswered(unsure)} destructive onConfirm={onConfirm} onCancel={onCancel} />
  const saved = stranded > 0
  const noun = stranded === 1 ? 'receipt' : 'receipts'
  return (
    <ConfirmSheet
      title={saved ? 'Leave without the receipts?' : 'Discard unsaved changes?'}
      message={
        saved
          ? `The transaction is saved. The ${stranded} ${noun} that failed to upload will be discarded. You can attach ${stranded === 1 ? 'it' : 'them'} later from the transaction.`
          : "Closing now will lose what you've entered."
      }
      confirmLabel={saved ? 'Leave' : 'Discard'}
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}

/** The two ways out of this modal that need confirming, kept together. */
export function ModalGuards({
  guards,
  onClose,
  onKeepOtherDraft,
}: {
  guards: ReturnType<typeof useDraftGuards>
  onClose: () => void
  onKeepOtherDraft: () => void
}) {
  const { confirming, discardingOther, stranded, unsure, cancel } = guards
  return (
    <>
      <Presence show={confirming} exitMs={EXIT_MS.sheet}>
        <CloseConfirm stranded={stranded} unsure={unsure} onConfirm={onClose} onCancel={cancel} />
      </Presence>
      <Presence show={discardingOther && !confirming} exitMs={EXIT_MS.sheet}>
        <ConfirmSheet
          title="Discard the other draft?"
          message="Your transactions were added. The single transaction you started on the other tab has not been saved."
          confirmLabel="Discard it"
          destructive
          onConfirm={onClose}
          onCancel={onKeepOtherDraft}
        />
      </Presence>
    </>
  )
}
