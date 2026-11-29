import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewWealthAccount } from '#src/domain/data/dataSource.ts'
import { patchWealthAccount, removeWealthAccount } from '#src/domain/application/wealthService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'
import { parseNumericId } from '#functions/_shared/params.ts'

export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const patch = await readJson<Partial<NewWealthAccount>>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await patchWealthAccount(repo, owner, id, patch))
  } catch (error) {
    mapAppError(error)
  }
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const { repo, owner } = context.data
  try {
    const { archived } = await removeWealthAccount(repo, owner, id)
    return json({ ok: true, archived })
  } catch (error) {
    mapAppError(error)
  }
}
