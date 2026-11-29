import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { approveAccessRequestById } from '#functions/_shared/access/accessService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<{ requestId?: string }>(context.request)
  const requestId = body.requestId?.trim()
  if (!requestId) throw new HttpError(400, 'Missing requestId')
  const deps = createAccessDeps(context.env)
  const result = await approveAccessRequestById(deps, requestId, context.data.authenticatedEmail)
  return json({ email: result.email, approved: true })
}
