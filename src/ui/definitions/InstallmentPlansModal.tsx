import { useRef, useState } from 'react'
import type { InstallmentPlan } from '#src/types.ts'
import type { ExpenseModel } from '../expenseModel'
import type { ExpenseActions } from '../actions'
import { forecastPaidCount, planProgress } from '#src/engine/index.ts'
import { shortMonthFullYearLabel } from '#src/engine/dates.ts'
import { EmptyState } from '../components/primitives'
import { CategoryIcon } from '../components/CategoryIcon'
import { Modal } from '../components/Modal'
import { ConfirmSheet } from '../components/ConfirmSheet'
import { PresenceValue } from '../components/Presence'
import { EXIT_MS } from '../hooks/motion'
import { useToast } from '../hooks/useToast'
import { InstallmentPlanForm } from './InstallmentPlanForm'
import defStyles from './definitions.module.css'
import styles from './InstallmentPlansManager.module.css'
import { usePopoverTrapPause } from '../hooks/usePopoverTrapPause'
import { unlessSaidElsewhere } from '../saveProblem'

function PlanRow({
  plan,
  model,
  actions,
  onEdit,
  onDelete,
}: {
  plan: InstallmentPlan
  model: ExpenseModel
  actions: ExpenseActions
  onEdit: () => void
  onDelete: () => void
}) {
  const progress = planProgress(plan, model.dataset.transactions)
  const forecastCount = forecastPaidCount(plan, model.dataset.transactions)
  const paidCount = Math.max(0, progress.paidCount - forecastCount)
  const pct = Math.min(100, Math.round((paidCount / plan.totalCount) * 100))
  const cat = model.lookup.category(plan.categoryId)
  return (
    <div className={plan.active ? styles.planRow : `${styles.planRow} ${styles.inactive}`}>
      <div className={styles.head}>
        <span className={styles.name}>
          <CategoryIcon icon={cat?.icon} name={cat?.name ?? plan.description} /> {plan.description}
        </span>
        <div className={styles.buttons}>
          <button type="button" className={defStyles.editBtn} onClick={onEdit}>
            Edit
          </button>
          <button
            type="button"
            className={defStyles.editBtn}
            onClick={() => void unlessSaidElsewhere(actions.updateInstallmentPlan(plan.id, { active: !plan.active }))}
          >
            {plan.active ? 'Complete' : 'Reactivate'}
          </button>
          <button type="button" className={`${defStyles.editBtn} ${styles.danger}`} onClick={onDelete}>
            Delete
          </button>
        </div>
      </div>
      <div className={styles.track}>
        <div className={styles.fill} style={{ width: `${pct}%` }} />
      </div>
      <span className={styles.stats}>
        {paidCount}/{plan.totalCount} paid
        {forecastCount > 0 ? ` · ${forecastCount} forecast` : ''} · {progress.remaining} remaining · Last payment{' '}
        {shortMonthFullYearLabel(progress.finalBudgetMonth)}
      </span>
    </div>
  )
}

interface Props {
  model: ExpenseModel
  actions: ExpenseActions
  onClose: () => void
}

/**
 * Delete asks first, and runs once: the question leaves inert, and a second answer that still reaches here finds the
 * delete already running.
 */
function usePlanDelete(
  actions: ExpenseActions,
  onTrapPausedChange: (paused: boolean) => void,
) {
  const { showToast } = useToast()
  const [asking, setAsking] = useState<InstallmentPlan | null>(null)
  const running = useRef(false)
  const ask = (plan: InstallmentPlan | null) => {
    setAsking(plan)
    onTrapPausedChange(plan !== null)
  }
  const confirm = async () => {
    if (!asking || running.current) return
    running.current = true
    const { id } = asking
    ask(null)
    try {
      await actions.deleteInstallmentPlan(id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete', 'error')
    } finally {
      running.current = false
    }
  }
  return { asking, ask, confirm }
}

export function InstallmentPlansModal({ model, actions, onClose }: Props) {
  const [editing, setEditing] = useState<InstallmentPlan | null>(null)
  // Pauses this Modal's own trap while the month popover or the delete question is open,
  // the same way TransactionModal does for its fields. Otherwise Escape closes both at once.
  const [trapPaused, pauseTrap] = usePopoverTrapPause()
  const del = usePlanDelete(actions, pauseTrap)
  const plans = model.dataset.installmentPlans

  return (
    <Modal
      title={editing ? `Edit ${editing.description}` : 'Installment plans'}
      onClose={onClose}
      trapPaused={trapPaused}
    >
      {editing ? (
        <InstallmentPlanForm
          plan={editing}
          model={model}
          actions={actions}
          onBack={() => setEditing(null)}
          onTrapPausedChange={pauseTrap}
        />
      ) : plans.length === 0 ? (
        <EmptyState firstTime>No installment plans yet.</EmptyState>
      ) : (
        plans.map((plan) => (
          <PlanRow
            key={plan.id}
            plan={plan}
            model={model}
            actions={actions}
            onEdit={() => setEditing(plan)}
            onDelete={() => del.ask(plan)}
          />
        ))
      )}
      <PresenceValue value={del.asking} exitMs={EXIT_MS.sheet}>
        {(held) => (
          <ConfirmSheet
            title="Delete installment plan?"
            message={`"${held.description}" will be removed permanently. Its payments stay in your transactions.`}
            confirmLabel="Delete"
            destructive
            onConfirm={() => void del.confirm()}
            onCancel={() => del.ask(null)}
          />
        )}
      </PresenceValue>
    </Modal>
  )
}
