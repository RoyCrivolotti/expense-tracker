import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { getGroupGrantsForUser } from '#functions/_shared/access/accessGroupService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { json } from '#functions/_shared/http.ts'

export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const deps = createAccessDeps(context.env)
  const groups = await getGroupGrantsForUser(deps, context.data.authenticatedEmail)
  return json({ groups })
}
