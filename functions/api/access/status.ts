import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { getAccessStatus } from '#functions/_shared/access/accessService.ts'
import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { sessionStatus } from '#functions/_shared/auth/sessionStatus.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json } from '#functions/_shared/http.ts'

export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const identity = context.data.identity
  if (identity?.via === 'session') {
    const { userId, idleDays } = identity
    const user = userId === null ? null : await createD1UserRepository(context.env).findUser(userId)
    if (!user || idleDays === null) throw new HttpError(401, 'Signed out', { 'WWW-Authenticate': 'Keel-Session-Ended' })
    return json(await sessionStatus(context.env.DB, user, idleDays))
  }
  const deps = createAccessDeps(context.env)
  const status = await getAccessStatus(deps, context.data.authenticatedEmail)
  return json(status)
}
