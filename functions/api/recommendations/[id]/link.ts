import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { linkRecommendation } from '#src/domain/application/recommendationService.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { recommendationId, refuse } from '#functions/_shared/recommendationRoute.ts'

const MAX_BODY_BYTES = 1024

/** Marks the recommendation as already entered by hand, pointing at that row. Creates nothing. */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = recommendationId(context.params.id)
  const body = await readJson<unknown>(context.request, MAX_BODY_BYTES)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  try {
    const result = await linkRecommendation(
      createD1CaptureRepository(context.env),
      context.data.repo,
      context.data.owner,
      id,
      (body as { transactionId?: unknown }).transactionId,
      new Date(),
    )
    if (!result.ok) refuse(result)
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
