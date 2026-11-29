import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewAccount } from '#src/domain/data/dataSource.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const input = await readJson<NewAccount>(context.request)
  if (!input.name?.trim()) throw new HttpError(400, 'Account name is required')
  const { repo, owner } = context.data
  return json(await repo.createAccount(owner, input), 201)
}
