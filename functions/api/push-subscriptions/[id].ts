import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1PushRepository } from '#functions/_shared/adapters/d1PushRepository.ts'
import { removePushDevice } from '#src/domain/application/pushService.ts'
import { HttpError, json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { routeParam } from '#functions/_shared/params.ts'

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Forgets a device. Another person's device and an unknown id both answer 404, so ids cannot be probed. */
export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = routeParam(context.params.id)
  if (!ID_PATTERN.test(id)) throw new HttpError(404, 'Device not found')
  try {
    if (!(await removePushDevice(createD1PushRepository(context.env), context.data.owner, id)))
      throw new HttpError(404, 'Device not found')
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
