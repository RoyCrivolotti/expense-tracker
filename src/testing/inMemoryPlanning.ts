import { validateDueDay, validatePlanInput } from '../domain/application/installmentPlanService'
import { BULK_REVISION_MESSAGE } from '../domain/data/bulkEdit'
import { SavedDifferentlyError, askedForPlan, askedForPlanOfPayment } from '../domain/data/savedRequest'
import type { NewGoalScenario, NewInstallmentPlan } from '../domain/data/dataSource'
import type { ExpensePlanning } from '../domain/ports/expensePlanning'
import { offPlan, withoutEmptiedPlans } from '../domain/engine/installments'
import type { GoalScenario, InstallmentPlan } from '../domain/types'
import { RepoHttpError } from './repoHttpError'
import { assertOwnedAccount, assertOwnedCategory } from './inMemoryGuards'
import { derivedTransactions, nextId, type InMemoryState, type Op, using } from './inMemoryStore'
import { updateTransaction } from './inMemoryTransactionWrites'

export const createScenario: Op<'createScenario'> = (
  state,
  owner,
  input,
) => {
  const store = state.storeFor(owner)
  if (!input.name?.trim()) throw new RepoHttpError(400, 'Scenario name is required')
  const scenario: GoalScenario = {
    id: nextId(store.goalScenarios),
    ...input,
    name: input.name.trim(),
    isActive: !store.goalScenarios.some((s) => s.isActive),
  }
  store.goalScenarios.push(scenario)
  return Promise.resolve({ ...scenario })
}

export const updateScenario: Op<'updateScenario'> = (
  state,
  owner,
  id,
  patch,
) => {
  const store = state.storeFor(owner)
  const index = store.goalScenarios.findIndex((s) => s.id === id)
  if (index < 0) throw new RepoHttpError(404, 'Scenario not found')
  const keys = Object.keys(patch) as (keyof NewGoalScenario)[]
  if (keys.length === 0) throw new RepoHttpError(400, 'Empty patch')
  const updated = { ...store.goalScenarios[index]!, ...patch, id }
  store.goalScenarios[index] = updated
  return Promise.resolve({ ...updated })
}

export const activateScenario: Op<'activateScenario'> = (
  state,
  owner,
  id,
) => {
  const store = state.storeFor(owner)
  const target = store.goalScenarios.find((s) => s.id === id)
  if (!target) throw new RepoHttpError(404, 'Scenario not found')
  store.goalScenarios = store.goalScenarios.map((s) => ({ ...s, isActive: s.id === id }))
  return Promise.resolve({ ...target, isActive: true })
}

export const deleteScenario: Op<'deleteScenario'> = (
  state,
  owner,
  id,
) => {
  const store = state.storeFor(owner)
  const index = store.goalScenarios.findIndex((s) => s.id === id)
  if (index < 0) throw new RepoHttpError(404, 'Scenario not found')
  store.goalScenarios.splice(index, 1)
  return Promise.resolve()
}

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
  const rows = [...store.transactions]
  const row = rows.find((t) => t.id === id)
  if (row && (row.planId ?? null) !== seenPlanId) throw new RepoHttpError(409, BULK_REVISION_MESSAGE)
  const plan = await createInstallmentPlan(state, owner, input.plan)
  const link = { planId: plan.id, installmentIndex: plan.startInstallmentIndex }
  try {
    const transaction = await updateTransaction(state, owner, id, { ...input.payment, ...link })
    const left = withoutEmptiedPlans(store.installmentPlans, store.accounts, rows, store.transactions)
    store.installmentPlans = left.plans
    store.transactions = left.transactions
    if (requestKey !== undefined) store.savedUnder.set(`plan:${requestKey}`, { ids: [plan.id], asked })
    return { transaction, plan }
  } catch (error) {
    // Mirrors the D1 adapter, whose batch saves all of it or nothing.
    store.installmentPlans = store.installmentPlans.filter((p) => p.id !== plan.id)
    throw error
  }
}

export const updateInstallmentPlan: Op<'updateInstallmentPlan'> = (
  state,
  owner,
  id,
  patch,
) => {
  const store = state.storeFor(owner)
  const index = store.installmentPlans.findIndex((p) => p.id === id)
  if (index < 0) throw new RepoHttpError(404, 'Installment plan not found')
  const keys = Object.keys(patch) as (keyof NewInstallmentPlan)[]
  if (keys.length === 0) throw new RepoHttpError(400, 'Empty patch')
  validateDueDay(patch.dueDayOfMonth)
  if (patch.accountId != null) assertOwnedAccount(store, patch.accountId)
  if (patch.categoryId != null) assertOwnedCategory(store, patch.categoryId)
  const { dueDayOfMonth, ...rest } = patch
  const updated: InstallmentPlan = { ...store.installmentPlans[index]!, ...rest, id }
  if ('dueDayOfMonth' in patch) {
    if (dueDayOfMonth != null) updated.dueDayOfMonth = dueDayOfMonth
    else delete updated.dueDayOfMonth
  }
  store.installmentPlans[index] = updated
  return Promise.resolve({ ...updated })
}

export const deleteInstallmentPlan: Op<'deleteInstallmentPlan'> = (
  state,
  owner,
  id,
) => {
  const store = state.storeFor(owner)
  const index = store.installmentPlans.findIndex((p) => p.id === id)
  if (index < 0) throw new RepoHttpError(404, 'Installment plan not found')
  store.installmentPlans.splice(index, 1)
  // Mirror the D1 adapter: no FK on plan_id, so unlink transactions instead
  // of leaving them pointing at a deleted plan.
  store.transactions = store.transactions.map((t) => (t.planId === id ? offPlan(t) : t))
  return Promise.resolve()
}

export function planning(state: InMemoryState): ExpensePlanning {
  return {
    createScenario: using(state, createScenario),
    updateScenario: using(state, updateScenario),
    activateScenario: using(state, activateScenario),
    deleteScenario: using(state, deleteScenario),
    createInstallmentPlan: using(state, createInstallmentPlan),
    addPlanToTransaction: using(state, addPlanToTransaction),
    updateInstallmentPlan: using(state, updateInstallmentPlan),
    deleteInstallmentPlan: using(state, deleteInstallmentPlan),
  }
}
