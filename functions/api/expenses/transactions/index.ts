import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { createTransaction } from '#src/domain/application/transactionService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const input = await readJson<NewTransaction>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createTransaction(repo, owner, input), 201)
  } catch (error) {
    mapAppError(error)
  }
}
