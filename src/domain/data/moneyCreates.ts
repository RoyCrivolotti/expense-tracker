import type { InstallmentPlan, Transaction } from '../types'
import type { NewInstallmentPlan, NewTransaction } from './dataSource'
import type { PlanForPayment, PlannedPayment } from './planForPayment'

/**
 * The creates that add money. Each takes the key of the press it belongs to (`requestKey.ts`): however often a key is
 * sent, it saves once, so a form that stays open after a failure sends the same one again. Without one each call is a
 * press of its own.
 */
export interface MoneyCreates {
  /** Resolves with the stored row, so a caller can attach receipts to its id. */
  createTransaction: (
    input: NewTransaction,
    key?: string,
  ) => Promise<Transaction>
  createTransactions: (
    inputs: NewTransaction[],
    key?: string,
  ) => Promise<Transaction[]>
  createInstallmentPlan: (
    input: NewInstallmentPlan,
    key?: string,
  ) => Promise<InstallmentPlan>
  /** A new plan for the saved payment `id`, and the payment's edit, in one request. */
  addPlanToTransaction: (
    id: number,
    input: PlanForPayment,
    key?: string,
  ) => Promise<PlannedPayment>
}
