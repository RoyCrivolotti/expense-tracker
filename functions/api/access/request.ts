import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { submitAccessRequest } from '#functions/_shared/access/accessService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { json } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const deps = createAccessDeps(context.env)
  const result = await submitAccessRequest(deps, context.data.authenticatedEmail)
  return json(result)
}
