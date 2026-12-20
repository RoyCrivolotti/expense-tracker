/**
 * What the two routes that send a person to a provider share: the public start, which signs in, and the signed-in one,
 * which confirms it is the person or adds a sign-in. Each reads its body, checks that a trip can start here, chooses
 * whose count it goes on, and hands over to `sendToProvider`. A start that is refused writes nothing.
 */
import type { Env } from '../env'
import { HttpError, json } from '../http'
import { deviceMarkFor, readDeviceMark } from './deviceMark'
import { iosAppIds } from './iosApp'
import { authorizeUrl } from './providers/authorizeUrl'
import { appleSettings, googleSettings, type SignInProvider } from './providers/providerSettings'
import { addressKey, admitAndRun, markKey, type Lane } from './rateCounter'
import { isSurface, type Surface } from './sessions'
import { RANDOM_TOKEN, deleteExpiredFlows, newFlow, type NewFlow } from './signInFlows'

export const MAX_START_BYTES = 1024

export interface StartRequest {
  provider: SignInProvider
  /** SHA-256 of the verifier the page keeps, base64url: the hand-over is redeemed with the verifier itself. */
  challenge: string
  surface: Surface
}

const FIELDS = ['provider', 'challenge', 'surface']

/**
 * The fields every start carries, and the body they came from. Any field that is neither one of them nor in `also` is
 * refused, so a page cannot believe it asked for something this server never read.
 */
export function readStart(
  body: unknown,
  also: readonly string[] = [],
): { start: StartRequest; fields: Record<string, unknown> } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object')
  }
  const fields = body as Record<string, unknown>
  const unknown = Object.keys(fields).find((name) => !FIELDS.includes(name) && !also.includes(name))
  if (unknown !== undefined) throw new HttpError(400, `Unknown field: ${unknown.slice(0, 40)}`)
  const { provider, challenge, surface } = fields
  if (provider !== 'google' && provider !== 'apple') throw new HttpError(400, 'Unknown provider')
  if (typeof challenge !== 'string' || !RANDOM_TOKEN.test(challenge)) {
    throw new HttpError(400, 'challenge must be a SHA-256 in base64url')
  }
  if (!isSurface(surface)) throw new HttpError(400, 'Unknown surface')
  return { start: { provider, challenge, surface }, fields }
}

/**
 * Whether a trip can start here at all, before anything is read or written: a 503 naming the setting when one is
 * missing. Answers the key the counter hashes under.
 */
export function rateKeyToStart(
  env: Env,
  start: StartRequest,
): string {
  if (start.provider === 'google') googleSettings(env)
  else appleSettings(env)
  if (start.surface === 'ios' && iosAppIds(env).length === 0) {
    console.warn('sign-in: IOS_APP_IDS names no app, so no sign-in can start from the iPhone app')
    throw new HttpError(503, 'Sign-in from the iPhone app is not configured: IOS_APP_IDS is not set')
  }
  const key = (env.SIGN_IN_RATE_KEY ?? '').trim()
  if (key === '') {
    console.warn('sign-in: SIGN_IN_RATE_KEY is not set, so no sign-in can start')
    throw new HttpError(503, 'Sign-in is not configured: SIGN_IN_RATE_KEY is not set')
  }
  return key
}

export interface Counted {
  lane: Lane
  who: string
}

/**
 * A browser with a device mark this server made has signed in before, and is counted in the `seen` lane as the person
 * the mark names; any other, a forged mark included, by its address in the `new` lane.
 */
export async function countedByBrowser(
  request: Request,
  key: string,
): Promise<Counted> {
  const mark = await readDeviceMark(request, key)
  if (mark !== null) return { lane: 'start:seen', who: await markKey(mark, key) }
  return { lane: 'start:new', who: await addressKey(request, key) }
}

/** Someone signed in, counted as themselves: the same key as the device mark in each of their browsers. */
export async function countedByPerson(
  userId: number,
  key: string,
): Promise<Counted> {
  return { lane: 'start:seen', who: await markKey(await deviceMarkFor(key, userId), key) }
}

/** Counts the start, stores the trip, and answers the address of the provider's page to send the person to. */
export async function sendToProvider(
  request: Request,
  env: Env,
  counted: Counted,
  flow: NewFlow,
  now: Date,
): Promise<Response> {
  const trip = await newFlow(env.DB, flow, now)
  const { firstThisMinute } = await admitAndRun(env.DB, counted.lane, counted.who, now, trip.insert)
  if (firstThisMinute) await deleteExpiredFlows(env.DB, now).run()
  return json({ authorizeUrl: await authorizeUrl(request, env, flow.provider, trip) })
}
