import type { InstallmentPlan, Transaction } from '../types'
import type { NewInstallmentPlan, NewTransaction } from './dataSource'
import type { PaymentWithPlan, PlanForPayment, PlannedPayment, SavedWithPlan } from './planForPayment'

/** What a request with a key saves: payments, a plan, or a plan with the payment it was made for. */
export type Saved = Transaction[] | InstallmentPlan | PlannedPayment | SavedWithPlan

/** A key was sent again with other content than it saved. Refused rather than saved or merged, with what it did save. */
export class SavedDifferentlyError extends Error {
  readonly saved: Saved
  constructor(saved: Saved) {
    super('This was already saved with other details')
    this.saved = saved
  }
}

/**
 * What a request asks to save, as text that is equal for two sendings of the same request: every field that is stored,
 * in a fixed order, with an absent one written as the empty value it is stored as.
 */
export function askedForTransactions(inputs: readonly NewTransaction[]): string {
  return JSON.stringify(
    inputs.map((t) => [
      t.date,
      t.budgetMonth,
      t.description,
      t.accountId,
      t.categoryId,
      t.type,
      t.amountCents,
      Boolean(t.cancelled),
      t.notes ?? '',
      t.flagId ?? null,
      t.planId ?? null,
      t.installmentIndex ?? null,
    ]),
  )
}

/** The same for an instalment plan. */
export function askedForPlan(p: NewInstallmentPlan): string {
  return JSON.stringify([
    p.description,
    p.totalCount,
    p.amountCents,
    p.accountId,
    p.categoryId,
    p.type,
    p.anchorBudgetMonth,
    p.startInstallmentIndex,
    p.dueDayOfMonth ?? null,
    Boolean(p.active),
  ])
}

/**
 * The same for a plan made for the payment `id`. An edit names only some fields, so they go by name, in one order.
 * `seenPlanId` is not stored, so it is no part of this.
 */
export function askedForPlanOfPayment(
  id: number,
  { payment, plan }: Omit<PlanForPayment, 'seenPlanId'>,
): string {
  const edit = Object.entries(payment).filter(([, value]) => value !== undefined)
  return JSON.stringify([id, edit.sort(([a], [b]) => (a < b ? -1 : 1)), askedForPlan(plan)])
}

/** The same for a new payment and its new plan. */
export const askedForPaymentWithPlan = ({ payment, plan }: PaymentWithPlan): string =>
  JSON.stringify([askedForTransactions([payment]), askedForPlan(plan)])
