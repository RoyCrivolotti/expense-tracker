import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewLabel } from '#src/domain/data/dataSource.ts'
import { patchLabel, removeLabel } from '#src/domain/application/labelService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { parseNumericId } from '#functions/_shared/params.ts'
import { json, readJson } from '#functions/_shared/http.ts'

export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const patch = await readJson<Partial<NewLabel>>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await patchLabel(repo, owner, id, patch))
  } catch (error) {
    mapAppError(error)
  }
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const { repo, owner } = context.data
  try {
    return json(await removeLabel(repo, owner, id))
  } catch (error) {
    mapAppError(error)
  }
}
