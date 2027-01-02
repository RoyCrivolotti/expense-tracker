/** What becomes of a plan when payments leave it, because they were deleted or taken off it. */
import type { Account, InstallmentPlan, StoredTransaction } from '../types'

interface PlansAndPayments<T extends StoredTransaction> {
  plans: InstallmentPlan[]
  transactions: T[]
}

/** The payment as it is once it is on no plan. */
export function offPlan<T extends StoredTransaction>(txn: T): T {
  const copy = { ...txn }
  delete copy.planId
  delete copy.installmentIndex
  return copy
}

/** The highest number among the payments that `after` has no longer on the plan that `before` had them on, by plan. */
function takenOff(
  before: readonly StoredTransaction[],
  after: readonly StoredTransaction[],
): Map<number, number> {
  const planNow = new Map(after.map((t) => [t.id, t.planId]))
  const highest = new Map<number, number>()
  for (const { id, planId, installmentIndex = 0 } of before) {
    if (planId === undefined || planId === planNow.get(id)) continue
    highest.set(planId, Math.max(installmentIndex, highest.get(planId) ?? 0))
  }
  return highest
}

/**
 * `plans` and `after` once a write has taken payments off their plans, `before` being the payments until then. Only a
 * plan on a deferred card changes, since the server creates its due payments by itself (`dbInstallmentBackfill.ts`): it
 * goes with its last payment, and otherwise keeps the number of the one that is gone, so that it is not created again. A
 * cancelled payment is not one there, so one that is left comes off the plan. On any other account a plan with no payment
 * is waiting for its first to be logged, and stays.
 */
export function withPaymentsOff<T extends StoredTransaction>(
  plans: InstallmentPlan[],
  accounts: readonly Account[],
  before: readonly StoredTransaction[],
  after: T[],
): PlansAndPayments<T> {
  const taken = takenOff(before, after)
  const paid = new Set(after.filter((t) => !t.cancelled).map((t) => t.planId))
  const deferred = new Set(accounts.filter((a) => a.settlement === 'deferred').map((a) => a.id))
  const changed = plans.filter((plan) => taken.has(plan.id) && deferred.has(plan.accountId))
  if (changed.length === 0) return { plans, transactions: after }
  const emptied = new Set<number | undefined>(changed.map((p) => p.id).filter((id) => !paid.has(id)))
  const kept = new Set(changed)
  return {
    plans: plans
      .filter((plan) => !emptied.has(plan.id))
      .map((plan) =>
        kept.has(plan) ? { ...plan, createdThrough: Math.max(taken.get(plan.id)!, plan.createdThrough ?? 0) } : plan,
      ),
    transactions: emptied.size === 0 ? after : after.map((t) => (emptied.has(t.planId) ? offPlan(t) : t)),
  }
}

/** How many of `plans` go with the payments `ids` when those are deleted, or taken off them. */
export function plansEmptiedBy(
  held: {
    installmentPlans: InstallmentPlan[]
    accounts: readonly Account[]
    transactions: readonly StoredTransaction[]
  },
  ids: Iterable<number>,
): number {
  const { installmentPlans: plans, accounts, transactions } = held
  const taken = new Set(ids)
  const left = transactions.filter((t) => !taken.has(t.id))
  return plans.length - withPaymentsOff(plans, accounts, transactions, left).plans.length
}
