import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { dismissRecommendation } from '#src/domain/application/recommendationService.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { recommendationId, refuse } from '#functions/_shared/recommendationRoute.ts'

/** Takes the recommendation off the list. It creates nothing. It takes no body. */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = recommendationId(context.params.id)
  try {
    const result = await dismissRecommendation(
      createD1CaptureRepository(context.env),
      context.data.owner,
      id,
      new Date(),
    )
    if (!result.ok) refuse(result)
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
