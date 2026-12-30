import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewInstallmentPlan } from '#src/domain/data/dataSource.ts'
import { createPlan } from '#src/domain/application/installmentPlanService.ts'
import { refusedCreate, requestKeyOf } from '#functions/_shared/requestKeys.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const input = await readJson<NewInstallmentPlan>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createPlan(repo, owner, input, requestKeyOf(context.request)), 201)
  } catch (error) {
    return refusedCreate(error)
  }
}
