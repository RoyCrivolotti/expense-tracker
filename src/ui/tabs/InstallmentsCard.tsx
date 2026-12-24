import { useState } from 'react'
import type { ExpenseActions } from '../actions'
import type { ExpenseModel } from '../expenseModel'
import { nextInstallmentSuggestion, paidInstallmentInMonth } from '#src/engine/index.ts'
import { Card, SectionTitle } from '../components/primitives'
import { Presence } from '../components/Presence'
import { InstallmentPlansModal } from '../definitions/InstallmentPlansModal'
import { EXIT_MS } from '../hooks/motion'
import { InstallmentRow, type CardRow } from './InstallmentRow'
import styles from './InstallmentsCard.module.css'

interface Props {
  model: ExpenseModel
  actions: ExpenseActions
  month: string
  /**
   * Drawn inside a sheet that already names it: no heading and no card around it, and "Manage plans" hands the plans
   * sheet to `onManage` rather than opening it over this one. Without it the card stands on the page and owns that sheet.
   */
  bare?: { onManage: () => void } | undefined
}

export function InstallmentsCard({ model, actions, month, bare }: Props) {
  const [managing, setManaging] = useState(false)
  const plans = model.dataset.installmentPlans
  // The sheet outlives the last plan: deleting it from there leaves the sheet open on its empty list, to be closed
  // like any other, rather than taking it and its question away mid-animation with the card.
  const sheet = (
    <Presence show={managing} exitMs={EXIT_MS.sheet}>
      <InstallmentPlansModal model={model} actions={actions} onClose={() => setManaging(false)} />
    </Presence>
  )
  if (plans.length === 0) return bare ? null : sheet

  const rows: CardRow[] = plans.flatMap((plan): CardRow[] => {
    const logged = paidInstallmentInMonth(plan, model.dataset.transactions, month)
    if (logged) return [{ kind: 'logged', plan, ...logged }]
    const suggestion = nextInstallmentSuggestion(plan, model.dataset.transactions, month)
    return suggestion ? [{ kind: 'due', plan, suggestion }] : []
  })

  const body = (
    <>
      <p className={styles.meta}>
        {rows.length > 0 ? 'Scheduled plan payments for this month, not predictions.' : 'Nothing scheduled this month.'}
      </p>
      {rows.length > 0 ? (
        <div className={styles.columns} aria-hidden="true">
          <span className={styles.colPlan}>Plan</span>
          <span className={styles.colAccount}>Account</span>
          <span className={styles.colLast}>Last payment</span>
          <span className={styles.colAmount}>Amount</span>
          <span className={styles.colStatus}>Status</span>
        </div>
      ) : null}
      {rows.map((row) => (
        <InstallmentRow key={row.plan.id} row={row} model={model} actions={actions} />
      ))}
      <button type="button" className={styles.manageBtn} onClick={bare ? bare.onManage : () => setManaging(true)}>
        Manage plans
      </button>
    </>
  )

  if (bare) return <div className={styles.card}>{body}</div>

  return (
    <>
      <SectionTitle>Installments</SectionTitle>
      <Card className={styles.card}>{body}</Card>
      {sheet}
    </>
  )
}
