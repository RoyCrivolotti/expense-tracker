import { offPlan } from '../domain/engine/paymentsOffPlans'
import type { InstallmentPlan, Transaction } from '../types'
import type { LedgerSource, NewInstallmentPlan } from './dataSource'

type PlanWrites = Pick<LedgerSource, 'createInstallmentPlan' | 'updateInstallmentPlan' | 'deleteInstallmentPlan'>

/** What the capture source holds that a plan write changes. Each write replaces a list rather than editing one. */
export interface PlanState {
  plans: InstallmentPlan[]
  rows: Transaction[]
}

/** A day sets the due day, null clears it, absent leaves it: as the API reads `dueDayOfMonth`. */
function withDueDay(
  plan: Omit<InstallmentPlan, 'dueDayOfMonth'>,
  dueDayOfMonth: number | null | undefined,
  previous?: number,
): InstallmentPlan {
  const day = dueDayOfMonth === undefined ? previous : dueDayOfMonth
  return day == null ? plan : { ...plan, dueDayOfMonth: day }
}

/**
 * The capture source's plan writes, kept in its state like its transactions: the page reads the plans back after a
 * write, so a plan only answered and not stored came back after it was deleted, and an edit reset every field the
 * patch did not name.
 */
export function docsCapturePlanWrites(
  state: () => PlanState,
  update: (next: Partial<PlanState>) => void,
  mintId: () => number,
): PlanWrites {
  return {
    createInstallmentPlan(input: NewInstallmentPlan) {
      const { dueDayOfMonth, ...rest } = input
      const plan = withDueDay({ ...rest, id: mintId() }, dueDayOfMonth)
      update({ plans: [...state().plans, plan] })
      return Promise.resolve(plan)
    },
    updateInstallmentPlan(
      id: number,
      patch: Partial<NewInstallmentPlan>,
    ) {
      const existing = state().plans.find((p) => p.id === id)
      if (!existing) return Promise.reject(new Error('Installment plan not found'))
      const { dueDayOfMonth, ...rest } = patch
      const { dueDayOfMonth: previous, ...kept } = existing
      const plan = withDueDay({ ...kept, ...rest, id }, dueDayOfMonth, previous)
      update({ plans: state().plans.map((p) => (p.id === id ? plan : p)) })
      return Promise.resolve(plan)
    },
    // As the API does: the payments stay, no longer tied to the plan.
    deleteInstallmentPlan(id: number) {
      const { plans, rows } = state()
      if (!plans.some((p) => p.id === id)) return Promise.reject(new Error('Installment plan not found'))
      update({
        plans: plans.filter((p) => p.id !== id),
        rows: rows.map((t) => (t.planId === id ? offPlan(t) : t)),
      })
      return Promise.resolve()
    },
  }
}

/**
 * The plan and then the payment's edit. Nothing reads this source between the two, so they need not be one write, and
 * one page uses it, so what that page saw is never out of date.
 */
export const docsCapturePlanForPayment =
  (source: () => LedgerSource): NonNullable<LedgerSource['addPlanToTransaction']> =>
  async (
    id,
    { payment, plan: input },
  ) => {
    const plan = await source().createInstallmentPlan!(input)
    const patch = { ...payment, planId: plan.id, installmentIndex: plan.startInstallmentIndex }
    const transaction = await source().updateTransaction!(id, patch)
    return { plan, transaction }
  }

/** The plan and then its payment, in two writes for the same reason. */
export const docsCapturePaymentWithPlan =
  (source: () => LedgerSource): NonNullable<LedgerSource['createTransactionWithPlan']> =>
  async ({ payment, plan: input }) => {
    const plan = await source().createInstallmentPlan!(input)
    const link = { planId: plan.id, installmentIndex: plan.startInstallmentIndex }
    return { plan, transaction: await source().createTransaction!({ ...payment, ...link }) }
  }
