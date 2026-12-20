/**
 * The statements on `apple_subscriptions`. Every read fails by throwing: a table that is missing or a D1 that fails is
 * never read as "no subscriptions", which would lapse someone who pays. The one write is `appleAnswerStatement`, which
 * `writeAppleAnswer` carries in a batch with the person's clock.
 */
import type { StoredSubscription } from './decide'
import { instantMs, sqlIsInstant } from './instant'

interface SubscriptionRow {
  original_transaction_id: string
  product_id: string
  status: number
  expires_at: string | null
  grace_expires_at: string | null
  auto_renew: number
  in_intro_offer: number
  revoked_at: string | null
}

/** A person's subscription rows, by the `user_id` index, in a fixed order so that a tie is decided the same way each time. */
export async function listSubscriptions(
  db: D1Database,
  userId: number,
): Promise<StoredSubscription[]> {
  const { results } = await db
    .prepare(
      `SELECT original_transaction_id, product_id, status, expires_at, grace_expires_at, auto_renew, in_intro_offer, revoked_at
       FROM apple_subscriptions WHERE user_id = ? ORDER BY original_transaction_id`,
    )
    .bind(userId)
    .all<SubscriptionRow>()
  return results.map((r) => ({
    originalTransactionId: r.original_transaction_id,
    productId: r.product_id,
    status: r.status,
    expiresAt: r.expires_at,
    graceExpiresAt: r.grace_expires_at,
    autoRenew: r.auto_renew,
    inIntroOffer: r.in_intro_offer,
    revokedAt: r.revoked_at,
  }))
}

/** A subscription Apple may still take money for: `renewsAt` is its stored expiry, `status` Apple's 1, 3 or 4. */
export interface StillRenewing {
  productId: string
  renewsAt: string | null
  status: number
}

/** The rows of `apple_subscriptions` that Apple renews: auto-renew on, and active, in billing retry or in grace. */
const RENEWS = 'auto_renew = 1 AND status IN (1, 3, 4)'

/** Those of them Apple may still take money for: Production. Sandbox rows carry no real money. */
export const MAY_STILL_CHARGE = `environment = 'Production' AND ${RENEWS}`

/**
 * The person's subscriptions that may still be charged (`MAY_STILL_CHARGE`). It reads what is stored and never
 * asks Apple, so a cancellation not yet heard of can only make it list one too many, which is the safe side for
 * a caller deciding whether to remove someone.
 */
export const stillRenewing = (
  db: D1Database,
  userId: number,
): Promise<StillRenewing[]> => renewingWhere(db, userId, MAY_STILL_CHARGE)

/**
 * The same with test purchases, for the person themselves: Apple's reviewer buys with one, and has to be told before
 * deleting the account, as anybody else is.
 */
export const renewingWithTests = (
  db: D1Database,
  userId: number,
): Promise<StillRenewing[]> => renewingWhere(db, userId, RENEWS)

async function renewingWhere(
  db: D1Database,
  userId: number,
  rule: string,
): Promise<StillRenewing[]> {
  const { results } = await db
    .prepare(
      `SELECT product_id, expires_at, status FROM apple_subscriptions
       WHERE user_id = ? AND ${rule}
       ORDER BY original_transaction_id`,
    )
    .bind(userId)
    .all<{ product_id: string; expires_at: string | null; status: number }>()
  return results.map((r) => ({ productId: r.product_id, renewsAt: r.expires_at, status: r.status }))
}

/** Apple's answer about one subscription, as the row holds it: dates in the one format, flags as 0 or 1. */
export interface AppleAnswerRow {
  originalTransactionId: string
  environment: 'Production' | 'Sandbox'
  productId: string
  status: number
  expiresAt: string | null
  graceExpiresAt: string | null
  autoRenew: 0 | 1
  inIntroOffer: 0 | 1
  revokedAt: string | null
  appleSignedAt: string
  checkedAt: string
  notice: { type: string; subtype: string | null; at: string } | null
}

/** Who holds a subscription, and the signing date of the answer it holds; null when Keel has no row for it. */
export async function subscriptionHolder(
  db: D1Database,
  originalTransactionId: string,
): Promise<{ userId: number | null; appleSignedAt: string } | null> {
  const row = await db
    .prepare('SELECT user_id, apple_signed_at FROM apple_subscriptions WHERE original_transaction_id = ?')
    .bind(originalTransactionId)
    .first<{ user_id: number | null; apple_signed_at: string }>()
  return row && { userId: row.user_id, appleSignedAt: row.apple_signed_at }
}

/** Whether an answer signed at `signedAt` is to be stored over one signed at `heldSignedAt`: the SQL's rule, in code. */
export function isNewerAnswer(
  signedAt: string,
  heldSignedAt: string,
): boolean {
  return Number.isNaN(instantMs(heldSignedAt)) || signedAt > heldSignedAt
}

/**
 * Stores `row` for `userId`: a subscription not held yet is bound to them, and a held one is updated only while it is
 * still theirs and only by a newer answer (`isNewerAnswer`, the same rule). A conflict never changes `user_id` or
 * `bound_at`, so a held subscription is never handed to someone else here. The notice columns keep the latest notice
 * when an answer comes without one. Nothing is inserted for a person who has no `users` row: Apple may have been asked
 * just before they were removed, and their subscription must not come back. One statement, so a batch can carry it.
 */
export function appleAnswerStatement(
  db: D1Database,
  userId: number,
  row: AppleAnswerRow,
): D1PreparedStatement {
  const keepNotice = (column: string) =>
    `${column} = CASE WHEN excluded.last_notice_at IS NULL THEN apple_subscriptions.${column} ELSE excluded.${column} END`
  return db
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         grace_expires_at, auto_renew, in_intro_offer, revoked_at, apple_signed_at, checked_at, last_notice_type,
         last_notice_subtype, last_notice_at, bound_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
       ON CONFLICT (original_transaction_id) DO UPDATE SET
         environment = excluded.environment, product_id = excluded.product_id, status = excluded.status,
         expires_at = excluded.expires_at, grace_expires_at = excluded.grace_expires_at,
         auto_renew = excluded.auto_renew, in_intro_offer = excluded.in_intro_offer, revoked_at = excluded.revoked_at,
         apple_signed_at = excluded.apple_signed_at, checked_at = excluded.checked_at,
         ${keepNotice('last_notice_type')}, ${keepNotice('last_notice_subtype')}, ${keepNotice('last_notice_at')}
       WHERE apple_subscriptions.user_id = excluded.user_id
         AND (excluded.apple_signed_at > apple_subscriptions.apple_signed_at
           OR NOT ${sqlIsInstant('apple_subscriptions.apple_signed_at')})`,
    )
    .bind(
      row.originalTransactionId,
      userId,
      row.environment,
      row.productId,
      row.status,
      row.expiresAt,
      row.graceExpiresAt,
      row.autoRenew,
      row.inIntroOffer,
      row.revokedAt,
      row.appleSignedAt,
      row.checkedAt,
      row.notice?.type ?? null,
      row.notice?.subtype ?? null,
      row.notice?.at ?? null,
      row.checkedAt,
      userId,
    )
}
