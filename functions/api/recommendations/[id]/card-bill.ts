import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { markCardBill, parseCardBillRequest } from '#src/domain/application/cardBillDecisions.ts'
import { json, readJson } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { recommendationId, refuse } from '#functions/_shared/recommendationRoute.ts'

const MAX_BODY_BYTES = 2048

/**
 * Marks a waiting payment as a deferred card's bill, `{ accountId, yearMonth, paidOn, with }`: the statement paid,
 * and the payment with the others in `with` taken off the list, in one batch. Without `yearMonth` and `paidOn` no
 * statement is written, for a bill already marked paid or with nothing to pay. Creates no expense, and teaches the
 * push's wording nothing.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = recommendationId(context.params.id)
  const body = await readJson<unknown>(context.request, MAX_BODY_BYTES)
  try {
    const result = await markCardBill(
      createD1CaptureRepository(context.env),
      context.data.owner,
      id,
      parseCardBillRequest(body, id),
      new Date(),
    )
    if (!result.ok) refuse(result)
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
