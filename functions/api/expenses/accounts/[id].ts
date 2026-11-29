import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { DeleteAccountOptions, NewAccount } from '#src/domain/data/dataSource.ts'
import { removeAccount } from '#src/domain/application/accountService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'
import { parseNumericId } from '#functions/_shared/params.ts'

export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const patch = await readJson<Partial<NewAccount>>(context.request)
  const { repo, owner } = context.data
  return json(await repo.updateAccount(owner, id, patch))
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const options = await readJson<DeleteAccountOptions>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await removeAccount(repo, owner, id, options))
  } catch (error) {
    mapAppError(error)
  }
}
