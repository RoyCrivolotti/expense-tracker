import { listAccessGroups } from '#functions/_shared/access/accessGroupService.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { json } from '#functions/_shared/http.ts'

export const onRequestGet: PagesFunction<Env, string, ExpensesData> = () => {
  return json({ groups: listAccessGroups() })
}
