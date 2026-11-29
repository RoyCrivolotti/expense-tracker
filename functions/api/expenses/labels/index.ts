import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewLabel } from '#src/domain/data/dataSource.ts'
import { createLabel } from '#src/domain/application/labelService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<NewLabel>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await createLabel(repo, owner, body), 201)
  } catch (error) {
    mapAppError(error)
  }
}
