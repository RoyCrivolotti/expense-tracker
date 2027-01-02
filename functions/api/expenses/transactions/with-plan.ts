import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createTransactionWithPlan } from '#src/domain/application/installmentPlanService.ts'
import { refusedCreate, requestKeyOf } from '#functions/_shared/requestKeys.ts'
import { json, readJson } from '#functions/_shared/http.ts'

/**
 * Adds a payment and the new instalment plan it is the first payment of, both or neither. `payment` is what
 * `POST /transactions` takes, less `planId` and `installmentIndex`, which come from the plan.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const input = await readJson<unknown>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createTransactionWithPlan(repo, owner, input, requestKeyOf(context.request)), 201)
  } catch (error) {
    return refusedCreate(error)
  }
}
