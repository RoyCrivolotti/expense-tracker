import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewFlag } from '#src/domain/data/dataSource.ts'
import { createFlag } from '#src/domain/application/flagService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<NewFlag>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createFlag(repo, owner, body), 201)
  } catch (error) {
    mapAppError(error)
  }
}
