import {
  MAX_START_BYTES,
  countedByBrowser,
  rateKeyToStart,
  readStart,
  sendToProvider,
} from '#functions/_shared/auth/startTrip.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { readJson } from '#functions/_shared/http.ts'

/**
 * `POST /api/auth/start {provider, challenge, surface}`: starts a trip to the provider and answers the address to send
 * the person to. A same-origin JSON request, so no other site can start one in someone's browser. Counted per device
 * mark or address block (`rateCounter.ts`); a start that is refused, for that or anything else, writes nothing. It
 * only signs in: a `mode`, like any other field, is refused.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  const { start } = readStart(await readJson<unknown>(request, MAX_START_BYTES))
  const key = rateKeyToStart(env, start)
  return sendToProvider(request, env, await countedByBrowser(request, key), start, new Date())
}
