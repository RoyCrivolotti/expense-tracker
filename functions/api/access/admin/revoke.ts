import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { revokeAccessByEmail } from '#functions/_shared/access/accessService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<{ email?: string }>(context.request)
  const email = body.email?.trim()
  if (!email) throw new HttpError(400, 'Missing email')
  const deps = createAccessDeps(context.env)
  const result = await revokeAccessByEmail(deps, email, context.data.authenticatedEmail)
  return json({ email: result.email, revoked: true, dataPurged: result.dataPurged })
}
