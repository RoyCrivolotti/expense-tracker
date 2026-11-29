import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { DeleteCategoryOptions, NewCategory } from '#src/domain/data/dataSource.ts'
import { patchCategory, removeCategory } from '#src/domain/application/categoryService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'
import { parseNumericId } from '#functions/_shared/params.ts'

export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const patch = await readJson<Partial<NewCategory>>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await patchCategory(repo, owner, id, patch))
  } catch (error) {
    mapAppError(error)
  }
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const options = await readJson<DeleteCategoryOptions>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await removeCategory(repo, owner, id, options))
  } catch (error) {
    mapAppError(error)
  }
}
