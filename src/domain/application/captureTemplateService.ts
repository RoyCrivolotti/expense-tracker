import type { CaptureRepository } from '../ports/captureRepository'
import type { IgnoredTemplate } from '../ports/captureTemplates'
import { RECOMMENDATION_ID_PATTERN, dismissRecommendation, type Decision } from './recommendationService'
import { ValidationError } from './validationError'

/** Template ids are UUIDs the Worker made. Anything else cannot be one. */
export const TEMPLATE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The person's ignored templates. Only that list exists for now, so the query must ask for it: a list of every
 * template is a different answer, and asking for it should not quietly get this one.
 */
export async function listCaptureTemplates(
  captures: CaptureRepository,
  owner: string,
  ignored: string | null,
): Promise<{ templates: IgnoredTemplate[] }> {
  if (ignored !== '1') throw new ValidationError('Only ignored=1 is supported')
  return { templates: await captures.listIgnoredTemplates(owner) }
}

/**
 * Mutes a template by the person's own choice and dismisses the payment they chose it from, in one batch. Other payments
 * of the template stay waiting, and nothing else is taught. The template must be the one of the notice that made the
 * payment, whose wording the person was shown; any other is `missing`. One they have added payments from is muted only
 * when they `confirmed` it. A payment decided already mutes nothing, except that a repeat of this request is no error.
 */
export async function ignoreCaptureTemplate(
  captures: CaptureRepository,
  owner: string,
  id: string,
  body: { recommendationId?: unknown; confirmed?: unknown },
  now: Date,
): Promise<Decision | { ok: false; reason: 'unconfirmed' }> {
  const { recommendationId, confirmed } = body
  if (typeof recommendationId !== 'string' || !RECOMMENDATION_ID_PATTERN.test(recommendationId)) {
    throw new ValidationError('recommendationId must name the payment')
  }
  const [rec, event] = await Promise.all([
    captures.getRecommendation(owner, recommendationId),
    captures.eventOfRecommendation(owner, recommendationId),
  ])
  if (!rec || !event?.facts || event.templateId !== id) return { ok: false, reason: 'missing' }
  if (rec.state === 'dismissed' && event.facts.ignoredAt !== null) return { ok: true }
  if (rec.state === 'open' && event.facts.accepts > 0 && confirmed !== true) return { ok: false, reason: 'unconfirmed' }
  return dismissRecommendation(captures, owner, recommendationId, now, id)
}

/** False when the id is not one of the person's templates, including an id that cannot be one. */
export async function unignoreCaptureTemplate(
  captures: CaptureRepository,
  owner: string,
  id: string,
): Promise<boolean> {
  return TEMPLATE_ID_PATTERN.test(id) && captures.unignoreTemplate(owner, id)
}
