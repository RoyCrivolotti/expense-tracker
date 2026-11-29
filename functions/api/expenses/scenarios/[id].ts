import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { ScenarioPatch } from '#src/domain/data/dataSource.ts'
import { patchScenario, removeScenario } from '#src/domain/application/goalService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { json, readJson } from '#functions/_shared/http.ts'
import { parseNumericId } from '#functions/_shared/params.ts'

export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const patch = await readJson<ScenarioPatch>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await patchScenario(repo, owner, id, patch))
  } catch (error) {
    mapAppError(error)
  }
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const { repo, owner } = context.data
  await removeScenario(repo, owner, id)
  return json({ ok: true })
}
