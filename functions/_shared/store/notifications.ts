/**
 * `POST /api/store/apple/notifications`: Apple says that someone renewed, cancelled or was refunded. The one public
 * route that can write outside the rate counter, so what it is sent is never believed. A notice is a reason to ask
 * Apple about a subscription Keel already holds, and every fact stored is Apple's answer to that question. The notice
 * is read only to find the row and to tell whether the answer the row holds is later than its news (`appleNotice.ts`),
 * and none of its words are stored.
 *
 * Apple takes any 200 as "heard", and sends a notice again, up to five times over about six days, after a 4xx or 5xx.
 * So a notice that is understood and needs nothing is a 200, and a 503 means Keel may not know its news yet and wants it again.
 * Nothing records that a notice was seen, so one sent again is checked again.
 */
import { claimedByNotice, type ClaimedNotice } from '../apple/appleNotice'
import { AppleApiError, type AppleEnvironment, type AppleStoreApi } from '../apple/appleStoreApi'
import type { AppleStoreSettings } from '../apple/appleStore'
import { addressKey, admitAndRun, admittedOnly, noticeLane, personKey } from '../auth/rateCounter'
import { instantMs } from '../entitlement/instant'
import type { Env } from '../env'
import { HttpError, error, json, readJson } from '../http'
import { recheckWithApple } from './recheck'
import { storeOff, storeSettings, type StoreDeps, type StoreHandler } from './storeRoute'

/** Apple's notices are about 20 KB: three signed payloads, each carrying its certificates. */
const MAX_NOTICE_BYTES = 64 * 1024

/** How long a notice the stored answer already covers is answered from the row, without asking Apple again. */
export const NOTICE_COOLDOWN_MS = 60_000

/** What became of a notice, for the log. The last two want it sent again. */
type Outcome =
  | 'nothing-to-check'
  | 'other-app'
  | 'unknown'
  | 'sandbox-off'
  | 'covered'
  | 'stored'
  | 'already-newer'
  | 'left-for-buyer'
  | 'not-yet-covered'
  | 'failed'

const SEND_AGAIN: ReadonlySet<Outcome> = new Set(['not-yet-covered', 'failed'])

interface NoticedRow {
  user_id: number
  environment: AppleEnvironment
  checked_at: string
  apple_signed_at: string
}

interface Check {
  db: D1Database
  apple: AppleStoreApi
  settings: AppleStoreSettings
  now: Date
}

export function notificationsRoute(deps: StoreDeps): StoreHandler {
  return async ({ request, env }) => {
    const settings = storeSettings(env)
    const apple = await deps.apple(env, request)
    if (apple === null) throw storeOff()
    const now = deps.now()
    await countNotice(request, env, now)
    const notice = await readNotice(request)
    const outcome = await outcomeOf(notice, { db: env.DB, apple, settings, now })
    // Apple's test notice is told apart by its own id, which is how the person who asked for it finds it.
    const test = notice.type === 'TEST' ? { uuid: notice.uuid } : {}
    // eslint-disable-next-line no-console
    console.log({ event: 'apple-notice', type: notice.type, outcome, ...test })
    if (!SEND_AGAIN.has(outcome)) return json({ ok: true })
    return error(503, 'Not now. Send it again later.', { 'Retry-After': '60' }, 'try_again')
  }
}

/**
 * Counts the notice by the address it came from, or refuses it with 429, before anything in it is read. The address is
 * hashed under the key sign-ins use, without which nobody can sign in, so nobody has a subscription to hear about.
 */
async function countNotice(
  request: Request,
  env: Env,
  now: Date,
): Promise<void> {
  const key = (env.SIGN_IN_RATE_KEY ?? '').trim()
  if (key === '') {
    console.warn('store: SIGN_IN_RATE_KEY is not set, so no notice from Apple can be taken')
    throw new HttpError(503, 'Notices are not configured')
  }
  await admitAndRun(env.DB, noticeLane(request), await addressKey(request, key), now, admittedOnly(env.DB))
}

/** The notice, or a 400 for a body that is not one, too large a body included. */
async function readNotice(request: Request): Promise<ClaimedNotice> {
  const body = await readJson<unknown>(request, MAX_NOTICE_BYTES).catch((e: unknown) => {
    if (e instanceof HttpError) return null
    throw e
  })
  const notice = claimedByNotice(body)
  if (notice === null) throw new HttpError(400, 'Not a notice from the App Store')
  return notice
}

/** The row a notice names, while the person it belongs to is still there. */
function noticedRow(
  db: D1Database,
  originalTransactionId: string,
): Promise<NoticedRow | null> {
  return db
    .prepare(
      `SELECT s.user_id, s.environment, s.checked_at, s.apple_signed_at
       FROM apple_subscriptions s JOIN users u ON u.id = s.user_id WHERE s.original_transaction_id = ?`,
    )
    .bind(originalTransactionId)
    .first<NoticedRow>()
}

async function outcomeOf(
  notice: ClaimedNotice,
  check: Check,
): Promise<Outcome> {
  const { db, settings, now } = check
  const id = notice.originalTransactionId
  if (id === null) return 'nothing-to-check'
  if (notice.bundleId !== settings.bundleId) return 'other-app'
  const row = await noticedRow(db, id)
  if (row === null) return 'unknown'
  // Left to end at its stored expiry, as in a refresh, whatever a notice says of it.
  if (row.environment === 'Sandbox' && !settings.acceptSandbox) return 'sandbox-off'
  // A later notice asks at once, so a card that recovers does not wait for Apple's next try; `apple-ask` is its limit.
  if (isCovered(row, notice) && wasJustChecked(row, now)) return 'covered'
  await admitAndRun(db, 'apple-ask', personKey(row.user_id), now, admittedOnly(db))
  return askApple(notice, id, row, check)
}

/** A check dated in the future, which only a wrong clock writes, counts as none. */
function wasJustChecked(
  row: NoticedRow,
  now: Date,
): boolean {
  const age = now.getTime() - instantMs(row.checked_at)
  return age >= 0 && age < NOTICE_COOLDOWN_MS
}

/**
 * Whether the answer the row holds was signed at or after the notice, so it already tells the news. Apple's two dates
 * are compared as Apple gave them. `checked_at` is no proof: a refresh moves it when Apple could not answer too, and
 * taking it as one would drop a refund for good. Nor is the notice's date held to this server's clock, which may run
 * behind Apple's: a forged date in the future only earns a 503.
 */
function isCovered(
  row: NoticedRow,
  notice: ClaimedNotice,
): boolean {
  return notice.signedDate <= instantMs(row.apple_signed_at)
}

/**
 * Asks Apple about the row, in the row's own environment and no other, and stores the answer. The notice is heard once
 * the row holds an answer signed at or after it; an earlier one is stored too, and the notice wanted again. One left for
 * the person who bought the subscription is heard as well, since their claim asks Apple itself. Any failure leaves the
 * row exactly as it was, `checked_at` included: otherwise anyone could hold off the person's own refresh for its ten
 * minutes by posting notices while Apple is down.
 */
async function askApple(
  notice: ClaimedNotice,
  originalTransactionId: string,
  row: NoticedRow,
  { db, apple, settings, now }: Check,
): Promise<Outcome> {
  try {
    const held = { originalTransactionId, environment: row.environment, holder: row.user_id }
    const { outcome } = await recheckWithApple(db, apple, held, settings, now)
    if (outcome === 'not-held') {
      console.error(`store: Apple's answer about person ${row.user_id}'s subscription did not hold it`)
      return 'failed'
    }
    if (outcome === 'left-for-buyer') return outcome
    const after = await noticedRow(db, originalTransactionId)
    return after === null || isCovered(after, notice) ? outcome : 'not-yet-covered'
  } catch (e) {
    const why = e instanceof AppleApiError ? e.kind : e instanceof Error ? e.message : 'unknown error'
    console.error(`store: checking person ${row.user_id}'s subscription after a notice failed (${why})`)
    return 'failed'
  }
}
