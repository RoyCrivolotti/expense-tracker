import type { InstallmentPlan, Transaction } from '../types'
import type { NewInstallmentPlan, NewTransaction } from './dataSource'

/**
 * A new instalment plan for a payment that is already saved, and the edit of the payment that goes with it, asked for in
 * one request. The payment becomes the plan's first instalment (`startInstallmentIndex`), so the edit names no plan.
 */
export interface PlanForPayment {
  payment: Omit<Partial<NewTransaction>, 'planId' | 'installmentIndex'>
  plan: NewInstallmentPlan
  /** The plan the payment was on when the person looked at it, or null for none. Another one by now is refused. */
  seenPlanId: number | null
}

/** What that saved: the payment as it is now, and the plan. */
export interface PlannedPayment {
  transaction: Transaction
  plan: InstallmentPlan
}

/**
 * A new payment and the new instalment plan it is the first payment of, asked for in one request. The payment takes its
 * place from the plan (`startInstallmentIndex`), so it names none.
 */
export interface PaymentWithPlan {
  payment: Omit<NewTransaction, 'planId' | 'installmentIndex'>
  plan: NewInstallmentPlan
}

/** What that saved, as it is now: a repeat may come after the payment was taken off its plan, and then `plan` is null. */
export interface SavedWithPlan {
  transaction: Transaction
  plan: InstallmentPlan | null
}
