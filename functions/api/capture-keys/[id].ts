import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { revokeCaptureKey } from '#src/domain/application/captureKeyService.ts'
import { CAPTURE_KEY_ID_PATTERN } from '#src/domain/capture/captureKey.ts'
import { HttpError, json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { routeParam } from '#functions/_shared/params.ts'

/** Takes effect on the next request the key makes. Another person's key, a revoked one and an unknown one all answer 404. */
export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const keyId = routeParam(context.params.id)
  if (!CAPTURE_KEY_ID_PATTERN.test(keyId)) throw new HttpError(404, 'Key not found')
  try {
    const revoked = await revokeCaptureKey(
      createD1CaptureRepository(context.env),
      context.data.owner,
      keyId,
      new Date(),
    )
    if (!revoked) throw new HttpError(404, 'Key not found')
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
