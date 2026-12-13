import { authorizeUrl } from '#functions/_shared/auth/providers/authorizeUrl.ts'
import {
  appleSettings,
  googleSettings,
  type SignInProvider,
} from '#functions/_shared/auth/providers/providerSettings.ts'
import { readDeviceMark } from '#functions/_shared/auth/deviceMark.ts'
import { addressKey, admitAndRun, markKey, type Lane } from '#functions/_shared/auth/rateCounter.ts'
import type { Surface } from '#functions/_shared/auth/sessions.ts'
import { RANDOM_TOKEN, deleteExpiredFlows, newFlow } from '#functions/_shared/auth/signInFlows.ts'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'

const MAX_BODY_BYTES = 1024

interface StartRequest {
  provider: SignInProvider
  /** SHA-256 of the verifier the page keeps, base64url: the hand-over is redeemed with the verifier itself. */
  challenge: string
  surface: Surface
}

/** The fields a start may carry. Anything else, a `mode` above all, is refused: the public start only signs in. */
const FIELDS = new Set(['provider', 'challenge', 'surface'])

function readStart(body: unknown): StartRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  const fields = body as Record<string, unknown>
  const unknown = Object.keys(fields).find((name) => !FIELDS.has(name))
  if (unknown !== undefined) throw new HttpError(400, `Unknown field: ${unknown.slice(0, 40)}`)
  if (fields.provider !== 'google' && fields.provider !== 'apple') throw new HttpError(400, 'Unknown provider')
  if (typeof fields.challenge !== 'string' || !RANDOM_TOKEN.test(fields.challenge)) {
    throw new HttpError(400, 'challenge must be a SHA-256 in base64url')
  }
  if (fields.surface !== 'web' && fields.surface !== 'ios') throw new HttpError(400, 'Unknown surface')
  return { provider: fields.provider, challenge: fields.challenge, surface: fields.surface }
}

function rateKey(env: Env): string {
  const key = (env.SIGN_IN_RATE_KEY ?? '').trim()
  if (key === '') {
    console.warn('sign-in: SIGN_IN_RATE_KEY is not set, so no sign-in can start')
    throw new HttpError(503, 'Sign-in is not configured: SIGN_IN_RATE_KEY is not set')
  }
  return key
}

/**
 * A browser with a device mark this server made has signed in before, and is counted in the `seen` lane as the person
 * the mark names; any other, a forged mark included, by its address in the `new` lane.
 */
async function laneOf(
  request: Request,
  key: string,
): Promise<{ lane: Lane; who: string }> {
  const mark = await readDeviceMark(request, key)
  if (mark !== null) return { lane: 'start:seen', who: await markKey(mark, key) }
  return { lane: 'start:new', who: await addressKey(request, key) }
}

/**
 * `POST /api/auth/start {provider, challenge, surface}`: starts a trip to the provider and answers the address to send
 * the person to. A same-origin JSON request, so no other site can start one in someone's browser. Counted per device
 * mark or address block (`rateCounter.ts`); a start that is refused, for that or anything else, writes nothing.
 */
export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { request, env } = context
  const start = readStart(await readJson<unknown>(request, MAX_BODY_BYTES))
  // Any setting missing is a 503 that names it, before anything is read or written.
  if (start.provider === 'google') googleSettings(env)
  else appleSettings(env)
  if (start.surface === 'ios') throw new HttpError(503, 'Signing in from the iPhone app is not set up here')
  const key = rateKey(env)
  const now = new Date()
  const trip = await newFlow(
    env.DB,
    { provider: start.provider, surface: start.surface, challenge: start.challenge },
    now,
  )
  const lane = await laneOf(request, key)
  const counted = await admitAndRun(env.DB, lane.lane, lane.who, now, trip.insert)
  if (counted.firstThisMinute) await deleteExpiredFlows(env.DB, now).run()
  return json({ authorizeUrl: await authorizeUrl(request, env, start.provider, trip) })
}
