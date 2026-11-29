import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { listCaptureTemplates } from '#src/domain/application/captureTemplateService.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/** `?ignored=1`: the templates the person's dismissals muted, by their masked words. Reads only. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    const ignored = new URL(context.request.url).searchParams.get('ignored')
    return json(await listCaptureTemplates(createD1CaptureRepository(context.env), context.data.owner, ignored))
  } catch (error) {
    mapAppError(error)
  }
}
