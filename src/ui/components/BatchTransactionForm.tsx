import { useEffect, useState } from 'react'
import { resolveInvestmentCategoryId } from '#src/data/investmentCategory.ts'
import { parseMoneyToCents, type MoneyFormat } from '#src/engine/money.ts'
import { PlusIcon } from '../icons'
import { useMoneyFormat } from '../hooks/moneyFormatContext'
import { useToast } from '../hooks/useToast'
import type { ExpenseActions } from '../actions'
import type { ExpenseModel } from '../expenseModel'
import { isRowEmpty, type DateBatchDraft } from './batchTransactionIntent'
import { useBatchDrafts } from './batchDrafts'
import { saveBatch } from './batchSave'
import { BatchGroup } from './BatchGroup'
import { AsSent } from './AsSent'
import { LeaveButton } from './LeaveButton'
import { FormError } from './TransactionFormParts'
import { useUnsureReporting } from './useTransactionSave'
import { noAnswer, sentAs } from '../unanswered'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { FlagField } from './FlagField'
import { createFlagInPlace } from './quickFlag'
import { Money } from './Money'
import formStyles from './TransactionForm.module.css'
import styles from './BatchTransactionForm.module.css'

interface BatchTransactionFormProps {
  model: ExpenseModel
  actions: ExpenseActions
  onClose: () => void
  hidden?: boolean
  onDirtyChange?: (dirty: boolean) => void
  /** Raised while the flag popover owns focus, so the Modal pauses its trap. */
  onTrapPausedChange?: ((paused: boolean) => void) | undefined
  /** Told what may be saved without the form knowing, in words, and null once there is nothing. */
  onUnsureChange?: (what: string | null) => void
  /** The way out while what was sent has had no answer, which asks first. */
  onLeaveUnanswered?: () => void
}

/** How many rows would be saved and what they add up to; empty rows and zero amounts do not count. */
function batchTotals(
  batches: DateBatchDraft[],
  format: MoneyFormat,
) {
  const saveableRows = batches.flatMap((b) =>
    b.rows.filter((r) => !isRowEmpty(r) && Math.abs(parseMoneyToCents(r.amount, format)) > 0),
  )
  const totalCents = saveableRows.reduce((sum, r) => sum + Math.abs(parseMoneyToCents(r.amount, format)), 0)
  return { count: saveableRows.length, totalCents }
}

function BatchFooter({
  count,
  totalCents,
  busy,
  unanswered,
  onLeave,
  onSave,
}: {
  count: number
  totalCents: number
  busy: boolean
  /** What was sent and got no answer, in words, or null. */
  unanswered: string | null
  onLeave: (() => void) | undefined
  onSave: () => void
}) {
  return (
    <>
      <p className={styles.summary} data-testid="batch-summary">
        {count} transaction{count === 1 ? '' : 's'} · <Money cents={totalCents} />
      </p>

      <FormError message={unanswered && noAnswer(unanswered)} />
      <div className={formStyles.actions}>
        {unanswered !== null && <LeaveButton off={false} onLeave={onLeave} />}
        <button type="button" className={`${formStyles.save} tapActive`} disabled={busy} onClick={onSave}>
          {busy ? 'Saving…' : unanswered !== null ? 'Try again' : `Add ${count} transaction${count === 1 ? '' : 's'}`}
        </button>
      </div>
    </>
  )
}

export function BatchTransactionForm(props: BatchTransactionFormProps) {
  const { model, actions, onClose, hidden, onDirtyChange, onTrapPausedChange } = props
  const format = useMoneyFormat()
  const { showToast } = useToast()

  const drafts = useBatchDrafts(model)
  const { batches } = drafts
  const [busy, setBusy] = useState(false)
  // The rows sent, from the press until it is known how that ended. Meanwhile they are all the form can send, so it
  // shows them and its fields are off: changed, they would be payments beside ones that may be saved.
  const [sent, setSent] = useState<NewTransaction[] | null>(null)
  const unsure = sent && sentAs(sent, format)
  useUnsureReporting(unsure, props.onUnsureChange)
  // Form-level, not per-row: the case this exists for is "flag this whole trip".
  const [flagId, setFlagId] = useState<number | null>(null)

  useEffect(() => {
    onDirtyChange?.(batches.some((b) => b.rows.some((r) => !isRowEmpty(r))) || flagId != null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batches, flagId])

  const investmentCategoryId = resolveInvestmentCategoryId(model.dataset.categories, model.dataset.settings)
  const { count, totalCents } = batchTotals(batches, format)

  const save = () =>
    saveBatch({
      ...{ batches, format, model, flagId, investmentCategoryId, actions, setBusy, showToast, onClose },
      setErrors: drafts.setErrors,
      unanswered: sent,
      onSent: setSent,
    })

  return (
    <div className={styles.root} hidden={hidden}>
      <AsSent when={sent !== null}>
        {batches.map((batch) => (
          <BatchGroup
            key={batch.id}
            {...drafts}
            batch={batch}
            removable={batches.length > 1}
            {...{ model, format, investmentCategoryId, onTrapPausedChange }}
          />
        ))}

        <button type="button" className={styles.addBatch} onClick={drafts.addBatch}>
          <PlusIcon /> Add another date
        </button>

        <div className={styles.flagField}>
          <FlagField
            flags={model.dataset.flags}
            value={flagId}
            onChange={setFlagId}
            label="Flag all of these"
            onTrapPausedChange={onTrapPausedChange}
            onCreate={createFlagInPlace(actions, model.dataset.flags)}
          />
        </div>
      </AsSent>

      <BatchFooter
        count={count}
        totalCents={totalCents}
        busy={busy}
        unanswered={busy ? null : unsure}
        onLeave={props.onLeaveUnanswered}
        onSave={() => void save()}
      />
    </div>
  )
}
