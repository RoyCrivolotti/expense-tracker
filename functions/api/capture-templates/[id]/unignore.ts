import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { unignoreCaptureTemplate } from '#src/domain/application/captureTemplateService.ts'
import { HttpError, json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { routeParam } from '#functions/_shared/params.ts'

/** The template's pushes make recommendations again. Another person's template, or no template, is a 404. No body. */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    const found = await unignoreCaptureTemplate(
      createD1CaptureRepository(context.env),
      context.data.owner,
      routeParam(context.params.id),
    )
    if (!found) throw new HttpError(404, 'Template not found')
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
