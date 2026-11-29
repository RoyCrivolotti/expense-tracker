import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewWealthAccount } from '#src/domain/data/dataSource.ts'
import { createWealthAccount } from '#src/domain/application/wealthService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const input = await readJson<NewWealthAccount>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createWealthAccount(repo, owner, input), 201)
  } catch (error) {
    mapAppError(error)
  }
}
