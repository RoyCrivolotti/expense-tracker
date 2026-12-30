import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { createTransaction } from '#src/domain/application/transactionService.ts'
import { refusedCreate, requestKeyOf } from '#functions/_shared/requestKeys.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const input = await readJson<NewTransaction>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createTransaction(repo, owner, input, requestKeyOf(context.request)), 201)
  } catch (error) {
    return refusedCreate(error)
  }
}
