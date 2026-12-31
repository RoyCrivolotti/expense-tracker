import type { InstallmentPlan, Transaction } from '../types'
import type { NewInstallmentPlan, NewTransaction } from './dataSource'

/** A key was sent again with other content than it saved. Refused rather than saved or merged, with what it did save. */
export class SavedDifferentlyError extends Error {
  readonly saved: Transaction[] | InstallmentPlan
  constructor(saved: Transaction[] | InstallmentPlan) {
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
