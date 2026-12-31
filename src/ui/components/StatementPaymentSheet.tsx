import { isNotSaved } from '#src/data/apiClient.ts'
import { useState } from 'react'
import { fullMonthLabel } from '#src/engine/index.ts'
import { todayLocalIso } from '../dates'
import { failureMessage } from '../hooks/useFailureToast'
import { usePopoverTrapPause } from '../hooks/usePopoverTrapPause'
import { DateInput } from './DateInput'
import { Modal } from './Modal'
import { Money } from './Money'
import { Pill } from './primitives'
import { Field } from './TransactionFields'
import formStyles from './TransactionForm.module.css'
import styles from './StatementPaymentSheet.module.css'

interface Props {
  cardName: string
  yearMonth: string
  amountCents: number
  paid: boolean
  paidOn?: string | undefined
  disabled?: boolean
  onSave: (
    paid: boolean,
    paidOn?: string,
  ) => Promise<void>
  onClose: () => void
}

type Persist = (
  nextPaid: boolean,
  nextPaidOn: string | undefined,
  closeAfter: boolean,
) => Promise<void>

/**
 * The words for a month that owes money, and for a credit, which is settled rather than paid: the same mark on the
 * statement, with the same effect on cash, in words that do not ask for money.
 */
function wordsFor(amountCents: number) {
  return amountCents < 0
    ? {
        open: 'Nothing to pay',
        done: 'Settled',
        mark: 'Mark as settled',
        undo: 'Mark as not settled',
        on: 'Settled on',
      }
    : { open: 'Due', done: 'Paid', mark: 'Mark as paid', undo: 'Mark as due', on: 'Paid on' }
}

type Words = ReturnType<typeof wordsFor>

/** The save error, and the one button that flips the statement between open and done. */
function SheetFooter({
  error,
  paid,
  disabled,
  draftDate,
  persist,
  words,
}: {
  error: string | null
  paid: boolean
  disabled: boolean
  draftDate: string
  persist: Persist
  words: Words
}) {
  return (
    <>
      {error ? (
        <p className={formStyles.error} role="alert">
          {error}
        </p>
      ) : null}
      <div className={formStyles.actions}>
        {paid ? (
          <button
            type="button"
            className={`${styles.secondary} tapActive`}
            disabled={disabled}
            onClick={() => void persist(false, undefined, true)}
          >
            {words.undo}
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.primary} tapActive`}
            disabled={disabled}
            onClick={() => void persist(true, draftDate, true)}
          >
            {words.mark}
          </button>
        )}
      </div>
    </>
  )
}

/**
 * What the month comes to and where it stands: a charge with its minus, a credit as money coming back, or nothing to
 * settle, as its row says, for a month whose spending and refunds cancel out.
 */
function AmountRow({ amountCents, paid, words }: { amountCents: number; paid: boolean; words: Words }) {
  const credit = amountCents < 0
  if (amountCents === 0) {
    return (
      <p className={styles.amountRow}>
        <Money cents={0} />
        <Pill>Nothing to settle</Pill>
      </p>
    )
  }
  return (
    <p className={styles.amountRow}>
      <span>
        {credit ? (
          <>
            Credit <Money cents={-amountCents} />
          </>
        ) : (
          <>
            Charge <Money cents={amountCents} type="expense" signed />
          </>
        )}
      </span>
      <Pill tone={paid ? 'success' : credit ? 'neutral' : 'warning'}>{paid ? words.done : words.open}</Pill>
    </p>
  )
}

/** Where a paid statement shows in Transactions. A credit has no payment row there to place. */
function PaymentHint({ amountCents }: { amountCents: number }) {
  if (amountCents < 0) return null
  return <p className={styles.hint}>Transactions shows this payment on the date it was paid.</p>
}

/** Saves the statement's mark. The sheet stays open when the save fails, so the user can see why and try again. */
function useStatementSave(
  onSave: Props['onSave'],
  onClose: () => void,
) {
  const [error, setError] = useState<string | null>(null)
  const persist: Persist = async (
    nextPaid,
    nextPaidOn,
    closeAfter,
  ) => {
    setError(null)
    try {
      await onSave(nextPaid, nextPaidOn)
    } catch (e) {
      setError(isNotSaved(e) ? null : failureMessage(e))
      return
    }
    if (closeAfter) onClose()
  }
  return { error, persist }
}

export function StatementPaymentSheet({
  cardName,
  yearMonth,
  amountCents,
  paid,
  paidOn,
  disabled = false,
  onSave,
  onClose,
}: Props) {
  // The date is a draft until the button sends it; once marked, picking another saves at once.
  const [draftDate, setDraftDate] = useState(todayLocalIso)
  // Pauses this Modal's own trap while the date popover is open, the same way
  // TransactionModal does for its fields — otherwise Escape closes both at once.
  const [datePopoverOpen, setDatePopoverOpen] = usePopoverTrapPause()
  const words = wordsFor(amountCents)

  const { error, persist } = useStatementSave(onSave, onClose)

  const pickDate = (iso: string) => {
    // A paid statement without a date is rejected by the server, so a blank is never saved.
    if (!iso) return
    if (!paid) setDraftDate(iso)
    else if (iso !== paidOn) void persist(true, iso, false)
  }

  return (
    <Modal
      title={`${cardName} statement`}
      subtitle={fullMonthLabel(yearMonth)}
      onClose={onClose}
      trapPaused={datePopoverOpen}
      keepsTitle
    >
      <AmountRow amountCents={amountCents} paid={paid} words={words} />
      {/* The lists open no sheet for a month at 0,00: this one reached it while open, and has nothing to mark. */}
      {amountCents !== 0 && (
        <>
          <Field label={words.on} as="div">
            <DateInput
              value={paid ? (paidOn ?? '') : draftDate}
              ariaLabel={`Statement ${words.on.toLowerCase()}`}
              disabled={disabled}
              onChange={pickDate}
              onTrapPausedChange={setDatePopoverOpen}
            />
          </Field>
          <PaymentHint amountCents={amountCents} />
          <SheetFooter
            error={error}
            paid={paid}
            disabled={disabled}
            draftDate={draftDate}
            persist={persist}
            words={words}
          />
        </>
      )}
    </Modal>
  )
}
