import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { getAccessStatus } from '#functions/_shared/access/accessService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { json } from '#functions/_shared/http.ts'

export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const deps = createAccessDeps(context.env)
  const status = await getAccessStatus(deps, context.data.authenticatedEmail)
  return json(status)
}
