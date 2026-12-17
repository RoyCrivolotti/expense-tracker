/**
 * What the store routes share: whether the store is on, who is asking, and the count that comes before anything else.
 * The routes exist only on a session host (the middleware answers 404 elsewhere), and all but the App Store's notices
 * need a session, so their caller is a signed-in person with a number. Nothing a store route stores comes from the request: every fact is Apple's own answer to a
 * request this server signed.
 */
import { appleStoreApi, appleStoreSettings, type AppleStoreSettings } from '../apple/appleStore'
import type { AppleStoreApi } from '../apple/appleStoreApi'
import { admitAndRun, admittedOnly, personKey } from '../auth/rateCounter'
import type { Env, ExpensesData } from '../env'
import { HttpError, json } from '../http'

/** What a store route reaches outside itself, so a test can hand it a stand-in Apple and a fixed moment. */
export interface StoreDeps {
  /** Apple's client for this request, or null when the store is off. */
  apple(
    env: Env,
    request: Request,
  ): Promise<AppleStoreApi | null>
  now(): Date
}

export const LIVE_STORE: StoreDeps = {
  apple: (
    env,
    request,
  ) => appleStoreApi(env, request),
  now: () => new Date(),
}

export type StoreHandler = PagesFunction<Env, string, ExpensesData>

/** A store that sells nothing has no routes: the same 404 as a path that does not exist. */
export const storeOff = () => new HttpError(404, 'Not found')

/** The store's settings, or the 404 of a store that is off. */
export function storeSettings(env: Env): AppleStoreSettings {
  const settings = appleStoreSettings(env)
  if (settings === null) throw storeOff()
  return settings
}

/** The signed-in person the request is for, which every store route but the App Store's notices has. */
export function storeCaller(data: ExpensesData): number {
  const userId = data.identity?.userId
  if (data.identity?.via !== 'session' || userId === null || userId === undefined) throw storeOff()
  return userId
}

/** Counts the request in the person's `store-claim` lane, or refuses it with 429. Nothing else has run yet. */
export async function countStoreRequest(
  db: D1Database,
  userId: number,
  now: Date,
): Promise<void> {
  await admitAndRun(db, 'store-claim', personKey(userId), now, admittedOnly(db))
}

/** A refusal the page reads by its code. */
export function refusal(
  status: number,
  code: string,
  message: string,
): Response {
  return json({ error: message, code }, status)
}

/** Apple could not answer now: the purchase may be real, so the caller is told "later", never "no". */
export const tryAgain = () =>
  refusal(503, 'try_again', 'The App Store could not be reached. Your purchase is kept; try again in a moment.')

/**
 * A `GET` of a store route: refused, so that no read ever makes a tag or asks Apple anything, and a 404 like every store
 * route while the store is off.
 */
export const storeRead: StoreHandler = ({ env }) => {
  storeSettings(env)
  return Promise.resolve(
    new Response(JSON.stringify({ error: 'Use POST' }), {
      status: 405,
      headers: { 'content-type': 'application/json; charset=utf-8', Allow: 'POST' },
    }),
  )
}
