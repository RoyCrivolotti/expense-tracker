import { answerSame, parseSameRequest } from '#src/domain/application/samePayment.ts'
import { createD1CaptureRepository } from './adapters/d1CaptureRepository'
import type { Env, ExpensesData } from './env'
import { json, readJson } from './http'
import { mapAppError } from './mapAppError'
import { recommendationId, refuse } from './recommendationRoute'

/** Two texts of a payment at most, each of a push's length. */
const MAX_BODY_BYTES = 8192

/**
 * The two answers to "Same payment?" are one request, told apart by the route.
 *
 * An answer is taken for any pair the rule allows, not only the one the list asks about now: another payment may have
 * arrived since and taken its place. That is safe because only the person can answer, the rule is checked again, and
 * nothing is written unless both items are as they saw them.
 *
 * A payment the server knows as a card's bill, by its sender's name or the person's earlier answer, is refused as one.
 * One whose amount alone points at a card is not: only the device knows whether it fits a monthly series, so the screen
 * asks about the bill first.
 */
export const samePaymentRoute =
  (same: boolean): PagesFunction<Env, string, ExpensesData> =>
  async (context) => {
    const id = recommendationId(context.params.id)
    const body = await readJson<unknown>(context.request, MAX_BODY_BYTES)
    try {
      const result = await answerSame(
        createD1CaptureRepository(context.env),
        context.data.repo,
        context.data.owner,
        id,
        same,
        parseSameRequest(body, id),
        new Date(),
      )
      if (!result.ok && result.reason === 'card-bill') {
        return json(
          { error: "One of these two may be a card's bill, which is asked about first", code: result.reason },
          409,
        )
      }
      if (!result.ok) refuse(result)
      return json({ ok: true })
    } catch (error) {
      mapAppError(error)
    }
  }
