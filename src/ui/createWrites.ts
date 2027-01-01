import { ApiError, wasRefused } from '../data/apiClient'
import type { ExpenseDataSource, NewTransaction } from '../data/dataSource'
import { announceRecommendationsChanged, submitRecommendation } from '../data/recommendationsApi'
import type { ExpenseActions } from './actions'
import type { ApplyPatch } from './bulkWrite'
import type { PaymentWithPlan, PlanForPayment } from '../domain/data/planForPayment'
import { patchAfterBulkCreate, patchAfterTransactionCreate } from './datasetPatches'
import { patchAfterCreateWithPlan, patchAfterPlanForPayment } from './planningPatches'

/** A new plan with the payment it is for, which is new or saved already. */
function planCreates(
  source: ExpenseDataSource,
  applyPatch: ApplyPatch,
  showSaved: (error: unknown) => never,
  readAgain: (() => void) | undefined,
): Pick<ExpenseActions, 'createTransactionWithPlan' | 'addPlanToTransaction'> {
  return {
    createTransactionWithPlan: async (
      input: PaymentWithPlan,
      key?: string,
    ) => {
      const made = await source.createTransactionWithPlan!(input, key).catch(showSaved)
      applyPatch((d) => patchAfterCreateWithPlan(d, made))
      return made
    },
    addPlanToTransaction: async (
      id: number,
      input: PlanForPayment,
      key?: string,
    ) => {
      const made = await source.addPlanToTransaction!(id, input, key).catch((error: unknown) => {
        // The payment is on another plan than the screen shows, which only a new read can put right.
        if (error instanceof ApiError && error.status === 409) readAgain?.()
        return showSaved(error)
      })
      const patch = { ...input.payment, planId: made.plan.id }
      applyPatch((d) => patchAfterPlanForPayment(d, made), { ids: [id], patch })
      return made
    },
  }
}

/**
 * The actions that add rows, and the one that adds a plan to a row. A captured payment is added by its own route, which
 * creates the row and settles the recommendation in one write, so it is told to any open list as soon as the row is in.
 */
export function createWrites(
  source: ExpenseDataSource,
  applyPatch: ApplyPatch,
  readAgain: (() => void) | undefined,
): Pick<
  ExpenseActions,
  | 'createTransaction'
  | 'createTransactions'
  | 'submitRecommendation'
  | 'createTransactionWithPlan'
  | 'addPlanToTransaction'
> {
  /** What an add that got no answer may have saved is shown by a new read. */
  const showSaved = (error: unknown): never => {
    if (!wasRefused(error)) readAgain?.()
    throw error
  }
  return {
    createTransaction: async (
      input: NewTransaction,
      key?: string,
    ) => {
      const txn = await source.createTransaction!(input, key).catch(showSaved)
      applyPatch((d) => patchAfterTransactionCreate(d, txn))
      return txn
    },
    submitRecommendation: async (
      id: string,
      input: NewTransaction,
    ) => {
      const txn = await submitRecommendation(id, input).catch(showSaved)
      applyPatch((d) => patchAfterTransactionCreate(d, txn))
      announceRecommendationsChanged()
      return txn
    },
    createTransactions: async (
      inputs: NewTransaction[],
      key?: string,
    ) => {
      const txns = await source.createTransactions!(inputs, key).catch(showSaved)
      applyPatch((d) => patchAfterBulkCreate(d, txns))
    },
    ...planCreates(source, applyPatch, showSaved, readAgain),
  }
}
