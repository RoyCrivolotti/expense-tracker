import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { forgetCardBillAnswer, listCardBillAnswers } from '#src/domain/application/cardBillDecisions.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/** A merchant key is at most 80 characters. */
const MAX_BODY_BYTES = 1024

/** The person's remembered answers to "is this a card bill?", newest first. Reads only. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    return json(await listCardBillAnswers(createD1CaptureRepository(context.env), context.data.owner))
  } catch (error) {
    mapAppError(error)
  }
}

/**
 * Forgets the answer for the merchant key the body names, kept out of the address like a card link's digits. 404 when
 * the person has no answer for it, which is also what a repeat after a lost answer gets.
 */
export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<unknown>(context.request, MAX_BODY_BYTES)
  try {
    if (!(await forgetCardBillAnswer(createD1CaptureRepository(context.env), context.data.owner, body))) {
      throw new HttpError(404, 'Answer not found')
    }
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
