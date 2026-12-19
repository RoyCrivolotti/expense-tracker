import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { createD1PushRepository } from '#functions/_shared/adapters/d1PushRepository.ts'
import { listPushDevices, savePushDevice } from '#src/domain/application/pushService.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/** An endpoint, two keys, a label and a zone name. */
const MAX_BODY_BYTES = 2048

/** The signed-in person's devices, without endpoints or keys, and how they chose to be told. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  try {
    return json(await listPushDevices(createD1PushRepository(context.env), context.data.owner, new Date()))
  } catch (error) {
    mapAppError(error)
  }
}

/**
 * Saves this device's subscription for the signed-in person. Body: `{ endpoint, keys: { p256dh, auth }, label, timeZone }`,
 * what `PushSubscription.toJSON()` gives plus the device's name and zone. A device saved again keeps its id. The endpoint
 * must be on a known push service, so the server can never be pointed at another address.
 */
export const onRequestPut: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<unknown>(context.request, MAX_BODY_BYTES)
  const { owner, identity } = context.data
  const who = { owner, sessionHash: identity?.sessionHash ?? null }
  try {
    const saved = await savePushDevice(createD1PushRepository(context.env), who, body, new Date(), () =>
      crypto.randomUUID(),
    )
    if (saved === 'limit') throw new HttpError(409, 'You already have the most devices allowed. Remove one first.')
    return json(saved)
  } catch (error) {
    mapAppError(error)
  }
}
