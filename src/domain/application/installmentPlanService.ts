import type { NewInstallmentPlan, NewTransaction } from '../data/dataSource'
import type { PlannedPayment, SavedWithPlan } from '../data/planForPayment'
import type { ExpenseRepository } from '../ports/expenseRepository'
import type { InstallmentPlan } from '../types'
import { validateTransactionPatch } from './transactionPatchValidation'
import { validateNewTransaction } from './transactionValidation'
import { ValidationError } from './validationError'

const YEAR_MONTH = /^\d{4}-\d{2}$/

export function validateDueDay(dueDay: number | null | undefined): void {
  if (dueDay != null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)) {
    throw new ValidationError('dueDayOfMonth must be between 1 and 31')
  }
}

/**
 * Ten years of monthly payments. Card and store financing runs to about 84 months and a car loan
 * to about 96; every installment becomes a month the engine walks, so the bound also keeps one
 * request from making a plan of millions.
 */
export const MAX_INSTALLMENT_COUNT = 120

function validateTotalCount(totalCount: number): void {
  if (!Number.isInteger(totalCount) || totalCount < 1) {
    throw new ValidationError('totalCount must be a positive integer')
  }
  if (totalCount > MAX_INSTALLMENT_COUNT) {
    throw new ValidationError(`totalCount must be ${MAX_INSTALLMENT_COUNT} or fewer`)
  }
}

function validateAmountCents(amountCents: number): void {
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new ValidationError('amountCents must be greater than zero')
  }
}

/** `totalCount` is the upper bound when the caller supplies one. */
function validateStartIndex(
  start: number,
  totalCount?: number,
): void {
  if (!Number.isInteger(start) || start < 1) {
    throw new ValidationError('startInstallmentIndex must be between 1 and totalCount')
  }
  if (totalCount != null && start > totalCount) {
    throw new ValidationError('startInstallmentIndex must be between 1 and totalCount')
  }
}

function validatePlanNumbers(input: NewInstallmentPlan): void {
  validateTotalCount(input.totalCount)
  validateAmountCents(input.amountCents)
  if (!input.accountId || !input.categoryId) {
    throw new ValidationError('accountId and categoryId are required')
  }
  validateStartIndex(input.startInstallmentIndex, input.totalCount)
  validateDueDay(input.dueDayOfMonth)
}

/**
 * The same numeric rules creation enforces, applied to whichever fields a patch
 * carries. Editing used to check only `dueDayOfMonth`, so a plan created with a
 * positive amount over a whole number of installments could be edited to neither.
 *
 * The one rule this cannot fully reach is `startInstallmentIndex <= totalCount` when
 * the patch moves the index without restating the count: the stored count is not in
 * hand here and the port has no single-plan read. The edit form always sends both, so
 * the gap is a hand-written patch, not a path the app takes.
 */
function validatePlanPatchNumbers(patch: Partial<NewInstallmentPlan>): void {
  if (patch.totalCount !== undefined) validateTotalCount(patch.totalCount)
  if (patch.amountCents !== undefined) validateAmountCents(patch.amountCents)
  if (patch.startInstallmentIndex !== undefined) {
    validateStartIndex(patch.startInstallmentIndex, patch.totalCount)
  }
  validateDueDay(patch.dueDayOfMonth)
}

export function validatePlanInput(input: NewInstallmentPlan): NewInstallmentPlan {
  const description = input.description?.trim()
  if (!description) throw new ValidationError('Description is required')
  if (!YEAR_MONTH.test(input.anchorBudgetMonth)) {
    throw new ValidationError('anchorBudgetMonth must be YYYY-MM')
  }
  validatePlanNumbers(input)
  return { ...input, description }
}

export async function createPlan(
  repo: ExpenseRepository,
  owner: string,
  input: NewInstallmentPlan,
  requestKey?: string,
): Promise<InstallmentPlan> {
  return repo.createInstallmentPlan(owner, validatePlanInput(input), requestKey)
}

function requirePlan(plan: unknown): NewInstallmentPlan {
  if (plan == null || typeof plan !== 'object') throw new ValidationError('plan is required')
  return plan as NewInstallmentPlan
}

/** The payment without its place in a plan, which it may not name: it comes from the new plan. */
function unplaced<T extends { planId?: unknown; installmentIndex?: unknown }>({
  planId,
  installmentIndex,
  ...payment
}: T): Omit<T, 'planId' | 'installmentIndex'> {
  if (planId !== undefined || installmentIndex !== undefined) {
    throw new ValidationError('The payment takes its place from the new plan, so it cannot name one')
  }
  return payment
}

/** A new payment and its new plan: `raw` is a `PaymentWithPlan`, unchecked. */
export async function createTransactionWithPlan(
  repo: ExpenseRepository,
  owner: string,
  raw: unknown,
  requestKey?: string,
): Promise<SavedWithPlan> {
  const { payment, plan } = (raw ?? {}) as { payment?: unknown; plan?: unknown }
  if (payment == null || typeof payment !== 'object') throw new ValidationError('payment is required')
  const input = {
    payment: unplaced(validateNewTransaction(payment as NewTransaction)),
    plan: validatePlanInput(requirePlan(plan)),
  }
  return repo.createTransactionWithPlan(owner, input, requestKey)
}

/** A new plan for a saved payment: `raw` is a `PlanForPayment`, unchecked. */
export async function addPlanToTransaction(
  repo: ExpenseRepository,
  owner: string,
  id: number,
  raw: unknown,
  requestKey?: string,
): Promise<PlannedPayment> {
  const { payment, plan, seenPlanId } = (raw ?? {}) as { payment?: unknown; plan?: unknown; seenPlanId?: unknown }
  const asked = requirePlan(plan)
  if (seenPlanId !== null && !Number.isInteger(seenPlanId))
    throw new ValidationError('seenPlanId must be a plan or null')
  const edit = unplaced(validateTransactionPatch(payment))
  return repo.addPlanToTransaction(
    owner,
    id,
    { payment: edit, plan: validatePlanInput(asked), seenPlanId: seenPlanId as number | null },
    requestKey,
  )
}

export async function patchPlan(
  repo: ExpenseRepository,
  owner: string,
  id: number,
  patch: Partial<NewInstallmentPlan>,
): Promise<InstallmentPlan> {
  if (Object.keys(patch).length === 0) throw new ValidationError('Empty patch')
  validatePlanPatchNumbers(patch)
  return repo.updateInstallmentPlan(owner, id, patch)
}

export async function removePlan(
  repo: ExpenseRepository,
  owner: string,
  id: number,
): Promise<void> {
  await repo.deleteInstallmentPlan(owner, id)
}
