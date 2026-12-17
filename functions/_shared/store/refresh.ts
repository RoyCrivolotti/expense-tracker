/**
 * `POST /api/store/apple/refresh`: the page asks when the person's entitlement may be out of date (a renewal not yet
 * heard of). Each of the caller's subscriptions not checked in the last 10 minutes is asked of Apple in its own
 * environment and Apple's answer stored through `recheckWithApple`; then the entitlement is answered. A person with no
 * subscription makes no call to Apple. Counted in the same lane as claims.
 */
import { AppleApiError, appleFailureOf, type AppleEnvironment, type AppleStoreApi } from '../apple/appleStoreApi'
import type { AppleStoreSettings } from '../apple/appleStore'
import { getEntitlement } from '../entitlement/entitlement'
import { instantMs } from '../entitlement/instant'
import { NotThisPersonsSubscription } from '../entitlement/writeAppleAnswer'
import { HttpError, json, readCappedText } from '../http'
import { recheckWithApple } from './recheck'
import {
  countStoreRequest,
  storeCaller,
  storeOff,
  storeSettings,
  type StoreDeps,
  type StoreHandler,
} from './storeRoute'

/** How long a subscription Apple was just asked about is taken as it is. */
export const REFRESH_COOLDOWN_MS = 10 * 60 * 1000

interface HeldRow {
  original_transaction_id: string
  environment: AppleEnvironment
  checked_at: string
}

/** The request carries nothing: an empty body or `{}`. */
async function readNothing(request: Request): Promise<void> {
  const text = (await readCappedText(request, 64)).trim()
  if (text !== '' && text !== '{}') throw new HttpError(400, 'A refresh takes no body')
}

export function refreshRoute(deps: StoreDeps): StoreHandler {
  return async ({ request, env, data }) => {
    const settings = storeSettings(env)
    const apple = await deps.apple(env, request)
    if (apple === null) throw storeOff()
    const caller = storeCaller(data)
    const now = deps.now()
    await countStoreRequest(env.DB, caller, now)
    await readNothing(request)

    const { results } = await env.DB.prepare(
      `SELECT original_transaction_id, environment, checked_at FROM apple_subscriptions
       WHERE user_id = ? ORDER BY original_transaction_id`,
    )
      .bind(caller)
      .all<HeldRow>()
    for (const row of results) {
      if (isDue(row, settings, now)) await recheck(env.DB, apple, caller, row, settings, now)
    }
    return json({ entitlement: await getEntitlement(env.DB, caller, now) })
  }
}

/**
 * Whether to ask Apple about `row` now: not checked in the last 10 minutes (a check dated in the future, which only a
 * wrong clock writes, counts as not checked), and not a Sandbox row while the sandbox is off, which then ends at its
 * stored expiry rather than being brought back to life.
 */
function isDue(
  row: HeldRow,
  settings: AppleStoreSettings,
  now: Date,
): boolean {
  if (row.environment === 'Sandbox' && !settings.acceptSandbox) return false
  const age = now.getTime() - instantMs(row.checked_at)
  return !(age >= 0 && age < REFRESH_COOLDOWN_MS)
}

/**
 * Apple's answer about one row, stored. A failure, Apple not knowing it, an answer that does not hold it or one left for
 * the person who bought it leaves Apple's answer in the row as it was, and only records that Apple was asked, so the 10
 * minutes hold either way.
 */
async function recheck(
  db: D1Database,
  apple: AppleStoreApi,
  caller: number,
  row: HeldRow,
  settings: AppleStoreSettings,
  now: Date,
): Promise<void> {
  try {
    const held = { originalTransactionId: row.original_transaction_id, environment: row.environment, holder: caller }
    if ((await recheckWithApple(db, apple, held, settings, now)).entitlement !== null) return
  } catch (e) {
    // The row left the caller while this ran (they were removed, or it moved): nothing of theirs to bring up to date.
    if (e instanceof NotThisPersonsSubscription) return
    if (!(e instanceof AppleApiError)) throw e
    if (appleFailureOf(e) === 'refused') console.error(`store: Apple refused a refresh for person ${caller}`)
  }
  await db
    .prepare('UPDATE apple_subscriptions SET checked_at = ? WHERE original_transaction_id = ? AND user_id = ?')
    .bind(now.toISOString(), row.original_transaction_id, caller)
    .run()
}
