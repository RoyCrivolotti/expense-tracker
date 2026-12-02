import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { markNotCardBill } from '#src/domain/application/cardBillDecisions.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { recommendationId, refuse } from '#functions/_shared/recommendationRoute.ts'

/**
 * The person says a waiting payment is not a card bill. It stays waiting, and the list stops asking about it and, for
 * a named merchant, about that merchant. Takes no body.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = recommendationId(context.params.id)
  try {
    const result = await markNotCardBill(createD1CaptureRepository(context.env), context.data.owner, id, new Date())
    if (!result.ok) refuse(result)
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
