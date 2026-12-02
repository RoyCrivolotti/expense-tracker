import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { dismissDuplicate } from '#src/domain/application/duplicateDismissal.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { recommendationId, refuse } from '#functions/_shared/recommendationRoute.ts'

const MAX_BODY_BYTES = 1024

/**
 * Takes an announced bill off the list as the duplicate of its charge, `{ charge: <id> }`, which stays. Unlike a plain
 * dismissal it does not count against the announcement's wording. Creates nothing.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = recommendationId(context.params.id)
  const body = await readJson<unknown>(context.request, MAX_BODY_BYTES)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  try {
    const result = await dismissDuplicate(
      createD1CaptureRepository(context.env),
      context.data.owner,
      id,
      (body as { charge?: unknown }).charge,
      new Date(),
    )
    if (!result.ok) refuse(result)
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
