import { mayAnswerBoth } from '../capture/duplicate'
import { merchantKeyOf } from '../capture/merchants'
import { nameForCharge } from '../capture/pairs'
import { isAnnounced } from '../capture/reviewDates'
import type { Recommendation } from '../ports/captureRecommendations'
import type { CaptureRepository } from '../ports/captureRepository'
import { learnAfterDecision } from './recommendationLearning'
import { openOne, pushOf, RECOMMENDATION_ID_PATTERN, type Decision } from './recommendationService'
import { ValidationError } from './validationError'

const textOf = (r: Recommendation) => ({ merchantRaw: r.merchantRaw, named: merchantKeyOf(r.merchantRaw) !== null })

/**
 * Dismisses an announced bill as the duplicate of its charge, `chargeId`, which stays to be reviewed. It is a dismissal
 * on the list and in the diagnostics, but teaches the announcement's wording nothing (`learnAfterDecision`). The charge
 * takes the announcement's merchant when it has none (`nameForCharge`), in the same batch, before the announcement's
 * text is blanked; from there it is suggested and learned like any named payment. The two
 * must be the announcement and the charge `mayAnswerBoth` lets answer for one payment, so the route cannot be used to
 * dismiss any other payment without it counting. Their amounts are not compared: the list pairs them on the amount the
 * person sees, which a wording can have learned to read differently from the push's first reading kept here.
 */
export async function dismissDuplicate(
  captures: CaptureRepository,
  owner: string,
  id: string,
  chargeId: unknown,
  now: Date,
): Promise<Decision | { ok: false; reason: 'not-a-pair' }> {
  if (typeof chargeId !== 'string' || !RECOMMENDATION_ID_PATTERN.test(chargeId)) {
    throw new ValidationError('charge must be the id of a recommendation')
  }
  const open = await openOne(captures, owner, id)
  if (!open.ok) return open
  const charge = await captures.getRecommendation(owner, chargeId)
  if (!charge) return { ok: false, reason: 'missing' }
  const announced = isAnnounced(open.rec.occurredAt, open.rec.localDate)
  if (!announced || !mayAnswerBoth(pushOf(open.rec), pushOf(charge))) return { ok: false, reason: 'not-a-pair' }
  const name = nameForCharge(textOf(charge), textOf(open.rec))
  const decision = {
    state: 'dismissed' as const,
    at: now.toISOString(),
    ...(name === null ? {} : { nameTo: { id: charge.id, was: charge.merchantRaw, name } }),
  }
  if (!(await captures.decideRecommendation(owner, id, decision))) return { ok: false, reason: 'decided' }
  await learnAfterDecision(captures, owner, open.rec, { kind: 'duplicate' }, now)
  return { ok: true }
}
