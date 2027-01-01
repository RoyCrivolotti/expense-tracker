import type { NewInstallmentPlan, NewTransaction } from '#src/data/dataSource.ts'
import type { Transaction } from '#src/types.ts'
import type { ExpenseActions } from '../actions'
import { splitInstallmentCents } from '#src/domain/engine/installments.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { pressed } from '#src/data/press.ts'
import type { InstallmentIntent } from './installmentIntent'

/** Day-of-month (1-31) from an ISO date, or null when unparseable. */
function dueDayFromDate(isoDate: string): number | null {
  const day = Number(isoDate.split('-')[2])
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null
}

/**
 * Build a new plan anchored to the transaction being saved, and the (sign-
 * preserving) amount the linked transaction itself should carry: the entered
 * amount as-is, or its share of the total when `splitTotal` is set.
 */
function planFromInput(
  input: NewTransaction,
  totalCount: number,
  startIndex: number,
  splitTotal: boolean,
): { plan: NewInstallmentPlan; amountCents: number } {
  const magnitude = Math.abs(input.amountCents)
  const { perInstallmentCents, remainderCents } = splitTotal
    ? splitInstallmentCents(magnitude, totalCount)
    : { perInstallmentCents: magnitude, remainderCents: 0 }
  const sign = input.amountCents < 0 ? -1 : 1
  return {
    plan: {
      description: input.description,
      amountCents: perInstallmentCents,
      totalCount,
      accountId: input.accountId,
      categoryId: input.categoryId,
      type: input.type,
      anchorBudgetMonth: input.budgetMonth,
      startInstallmentIndex: startIndex,
      dueDayOfMonth: dueDayFromDate(input.date),
      active: true,
    },
    amountCents: (perInstallmentCents + remainderCents) * sign,
  }
}

type NewPlanIntent = Extract<InstallmentIntent, { kind: 'new' }>

const planOfIntent = (
  input: NewTransaction,
  intent: NewPlanIntent,
) => planFromInput(input, intent.totalCount, intent.installmentIndex, intent.splitTotal ?? false)

/**
 * Create a plan and then a transaction on it. If the transaction is refused
 * after the plan is created, delete the plan so we don't leave an orphan with
 * no payments (best-effort: a cleanup failure is logged, not thrown, so the
 * caller still surfaces the original error). When either got no answer the plan
 * stays: the form sends `input` again as it was, and that finds both.
 */
function createPlanAndTransaction(
  actions: ExpenseActions,
  input: NewTransaction,
  intent: NewPlanIntent,
): Promise<Transaction> {
  const { plan, amountCents } = planOfIntent(input, intent)
  return pressed(input, async (press) => {
    const { id: planId } = await press.step('plan', (key) => actions.createInstallmentPlan(plan, key))
    const row = { ...input, amountCents, planId, installmentIndex: intent.installmentIndex }
    try {
      return await press.step('payment', (key) => actions.createTransaction(row, key))
    } catch (error) {
      if (error instanceof MaybeSavedError) throw error
      try {
        await actions.deleteInstallmentPlan(planId)
      } catch (cleanupError) {
        console.error('Failed to roll back orphaned installment plan', cleanupError)
      }
      throw error
    }
  })
}

/**
 * Create a transaction, applying whatever installment intent the form collected.
 *
 * Resolves with the stored row rather than void: the add form stages receipts
 * before the transaction exists, and needs the new id to upload them against.
 */
export async function createTransactionWithIntent(
  actions: ExpenseActions,
  input: NewTransaction,
  intent: InstallmentIntent | undefined,
): Promise<Transaction> {
  if (intent?.kind === 'new') return createPlanAndTransaction(actions, input, intent)
  const row =
    intent?.kind === 'link' ? { ...input, planId: intent.planId, installmentIndex: intent.installmentIndex } : input
  return pressed(input, (press) => press.step('payment', (key) => actions.createTransaction(row, key)))
}

/** Update a transaction, applying whatever installment intent the form collected. */
export async function updateTransactionWithIntent(
  actions: ExpenseActions,
  id: number,
  input: NewTransaction,
  intent: InstallmentIntent | undefined,
): Promise<void> {
  if (intent?.kind === 'new') {
    // One request, not a plan and then an edit: between the two, any device's read of the ledger finds a plan with no
    // payment, and the server adds the payment that is due, which is this one a second time.
    const { plan, amountCents } = planOfIntent(input, intent)
    const asked = { payment: { ...input, amountCents }, plan, seenPlanId: intent.seenPlanId ?? null }
    await pressed(input, (press) => press.step('plan', (key) => actions.addPlanToTransaction(id, asked, key)))
    return
  }
  if (intent?.kind === 'link') {
    await actions.updateTransaction(id, {
      ...input,
      planId: intent.planId,
      installmentIndex: intent.installmentIndex,
    })
    return
  }
  if (intent?.kind === 'unlink') {
    await actions.updateTransaction(id, { ...input, planId: null })
    return
  }
  await actions.updateTransaction(id, input)
}

/**
 * Save the form: an update when the row is known, else a create. A create from a captured payment goes through that
 * recommendation instead, which makes the row and settles it in one write, so a plan cannot ride along. After a
 * `MaybeSavedError` the caller sends the same `input` object again, and nothing else (`pressed`).
 */
export async function saveTransaction(
  actions: ExpenseActions,
  input: NewTransaction,
  id: number | undefined,
  intent: InstallmentIntent | undefined,
  recommendationId: string | undefined,
): Promise<Transaction | null> {
  if (id != null) {
    await updateTransactionWithIntent(actions, id, input, intent)
    return null
  }
  if (recommendationId && actions.submitRecommendation) {
    if (intent && intent.kind !== 'none') throw new Error('A captured payment cannot start or join an installment plan')
    return actions.submitRecommendation(recommendationId, input)
  }
  return createTransactionWithIntent(actions, input, intent)
}
