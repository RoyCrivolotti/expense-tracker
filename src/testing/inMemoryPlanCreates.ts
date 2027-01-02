/** The writes that make a plan: alone, with a new payment, or for one that is saved. */
import { validatePlanInput } from '../domain/application/installmentPlanService'
import { BULK_REVISION_MESSAGE } from '../domain/data/bulkEdit'
import {
  SavedDifferentlyError,
  askedForPaymentWithPlan,
  askedForPlan,
  askedForPlanOfPayment,
} from '../domain/data/savedRequest'
import type { InstallmentPlan } from '../domain/types'
import { RepoHttpError } from './repoHttpError'
import { assertOwnedAccount, assertOwnedCategory } from './inMemoryGuards'
import { derivedTransactions, nextId, type Op } from './inMemoryStore'
import { insertOne, updateTransaction } from './inMemoryTransactionWrites'

export const createInstallmentPlan: Op<'createInstallmentPlan'> = (
  state,
  owner,
  input,
  requestKey,
) => {
  const store = state.storeFor(owner)
  const validated = validatePlanInput(input)
  const request = requestKey === undefined ? undefined : store.savedUnder.get(`plan:${requestKey}`)
  const before = store.installmentPlans.find((p) => request?.ids.includes(p.id))
  if (request && before) {
    if (request.asked !== askedForPlan(validated)) return Promise.reject(new SavedDifferentlyError(before))
    return Promise.resolve({ ...before })
  }
  assertOwnedAccount(store, validated.accountId)
  assertOwnedCategory(store, validated.categoryId)
  const { dueDayOfMonth, ...rest } = validated
  const plan: InstallmentPlan = {
    id: nextId(store.installmentPlans),
    ...rest,
    ...(dueDayOfMonth != null ? { dueDayOfMonth } : {}),
  }
  store.installmentPlans.push(plan)
  if (requestKey !== undefined)
    store.savedUnder.set(`plan:${requestKey}`, { ids: [plan.id], asked: askedForPlan(validated) })
  return Promise.resolve({ ...plan })
}

/** A repeat whose payment was deleted since adds both again: the D1 adapter's tests have what becomes of its plan. */
export const createTransactionWithPlan: Op<'createTransactionWithPlan'> = async (
  state,
  owner,
  input,
  requestKey,
) => {
  const store = state.storeFor(owner)
  const asked = askedForPaymentWithPlan(input)
  const request = requestKey === undefined ? undefined : store.savedUnder.get(requestKey)
  const before = derivedTransactions(store).find((row) => request?.ids.includes(row.id))
  if (request && before) {
    const plan = store.installmentPlans.find((p) => p.id === before.planId)
    const saved = { transaction: before, plan: plan ? { ...plan } : null }
    if (request.asked !== asked) throw new SavedDifferentlyError(saved)
    return saved
  }
  const plan = await createInstallmentPlan(state, owner, input.plan)
  try {
    const link = { planId: plan.id, installmentIndex: plan.startInstallmentIndex }
    const transaction = insertOne(state, owner, { ...input.payment, ...link })
    if (requestKey !== undefined) store.savedUnder.set(requestKey, { ids: [transaction.id], asked })
    return { transaction, plan: { ...store.installmentPlans.find((p) => p.id === plan.id)! } }
  } catch (error) {
    store.installmentPlans = store.installmentPlans.filter((p) => p.id !== plan.id)
    throw error
  }
}

export const addPlanToTransaction: Op<'addPlanToTransaction'> = async (
  state,
  owner,
  id,
  input,
  requestKey,
) => {
  const store = state.storeFor(owner)
  const asked = askedForPlanOfPayment(id, input)
  const request = requestKey === undefined ? undefined : store.savedUnder.get(`plan:${requestKey}`)
  const before = store.installmentPlans.find((p) => request?.ids.includes(p.id))
  if (request && before) {
    const transaction = derivedTransactions(store).find((row) => row.id === id)
    if (!transaction) throw new RepoHttpError(404, 'Transaction not found')
    const saved = { transaction, plan: { ...before } }
    if (request.asked !== asked) throw new SavedDifferentlyError(saved)
    return saved
  }
  const { seenPlanId } = input
  const row = store.transactions.find((t) => t.id === id)
  if (row && (row.planId ?? null) !== seenPlanId) throw new RepoHttpError(409, BULK_REVISION_MESSAGE)
  const plan = await createInstallmentPlan(state, owner, input.plan)
  const link = { planId: plan.id, installmentIndex: plan.startInstallmentIndex }
  try {
    const transaction = await updateTransaction(state, owner, id, { ...input.payment, ...link })
    if (requestKey !== undefined) store.savedUnder.set(`plan:${requestKey}`, { ids: [plan.id], asked })
    return { transaction, plan }
  } catch (error) {
    // Mirrors the D1 adapter, whose batch saves all of it or nothing.
    store.installmentPlans = store.installmentPlans.filter((p) => p.id !== plan.id)
    throw error
  }
}
