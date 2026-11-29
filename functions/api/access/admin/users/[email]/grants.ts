import { createAccessDeps } from '#functions/_shared/access/createAccessDeps.ts'
import { updateUserGroupGrants } from '#functions/_shared/access/accessGroupService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'
import type { AccessGroupId } from '#src/domain/accessGroups.ts'

export const onRequestPatch: PagesFunction<Env, 'email', ExpensesData> = async (context) => {
  const email = decodeURIComponent(String(context.params.email ?? ''))
    .trim()
    .toLowerCase()
  if (!email) throw new HttpError(400, 'Missing email')
  const body = await readJson<{ groups?: Partial<Record<AccessGroupId, boolean>> }>(context.request)
  if (!body.groups || typeof body.groups !== 'object') {
    throw new HttpError(400, 'Missing groups')
  }
  const deps = createAccessDeps(context.env)
  const result = await updateUserGroupGrants(deps, email, context.data.authenticatedEmail, body.groups)
  return json(result)
}
