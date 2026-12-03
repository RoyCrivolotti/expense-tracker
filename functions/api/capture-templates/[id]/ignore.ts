import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { ignoreCaptureTemplate } from '#src/domain/application/captureTemplateService.ts'
import { json, readJson } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { routeParam } from '#functions/_shared/params.ts'
import { refuse } from '#functions/_shared/recommendationRoute.ts'

const MAX_BODY_BYTES = 1024

/**
 * The template's pushes make no more recommendations, and the payment it was chosen from (`recommendationId`) is
 * dismissed. `confirmed` is needed for a template with payments added. A refusal changes nothing.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<{ recommendationId?: unknown; confirmed?: unknown } | null>(
    context.request,
    MAX_BODY_BYTES,
  )
  try {
    const result = await ignoreCaptureTemplate(
      createD1CaptureRepository(context.env),
      context.data.owner,
      routeParam(context.params.id),
      body ?? {},
      new Date(),
    )
    if (!result.ok) refuse(result)
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
