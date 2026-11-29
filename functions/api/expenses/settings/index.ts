import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { ExpenseSettings } from '#src/domain/types.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPut: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const patch = await readJson<Partial<ExpenseSettings>>(context.request)
  const { repo, owner } = context.data
  return json(await repo.updateSettings(owner, patch))
}
