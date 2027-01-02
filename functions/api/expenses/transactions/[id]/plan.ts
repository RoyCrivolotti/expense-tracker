import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { addPlanToTransaction } from '#src/domain/application/installmentPlanService.ts'
import { refusedCreate, requestKeyOf } from '#functions/_shared/requestKeys.ts'
import { parseNumericId } from '#functions/_shared/params.ts'
import { json, readJson } from '#functions/_shared/http.ts'

/**
 * Makes a new instalment plan for a payment that is already saved. One request and not a plan and then an edit, so that
 * the plan is never there without its payment. `payment` is what `PATCH /transactions/:id` takes, less `planId` and
 * `installmentIndex`, which come from the plan. `seenPlanId` is the plan the page shows the payment on, or null: a 409
 * when that is no longer so.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const input = await readJson<unknown>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await addPlanToTransaction(repo, owner, id, input, requestKeyOf(context.request)), 201)
  } catch (error) {
    return refusedCreate(error)
  }
}
