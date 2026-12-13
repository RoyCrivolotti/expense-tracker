/**
 * Reads of `apple_subscriptions`. Every one fails by throwing: a table that is missing or a D1 that fails is never
 * read as "no subscriptions", which would lapse someone who pays.
 */
import type { StoredSubscription } from './decide'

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

/**
 * The person's subscriptions that may still be charged: Production, auto-renew on, and active, in billing retry or
 * in grace, since Apple may take money in each. Sandbox rows carry no real money. It reads what is stored and never
 * asks Apple, so a cancellation not yet heard of can only make it list one too many, which is the safe side for
 * a caller deciding whether to remove someone.
 */
export async function stillRenewing(
  db: D1Database,
  userId: number,
): Promise<StillRenewing[]> {
  const { results } = await db
    .prepare(
      `SELECT product_id, expires_at, status FROM apple_subscriptions
       WHERE user_id = ? AND environment = 'Production' AND auto_renew = 1 AND status IN (1, 3, 4)
       ORDER BY original_transaction_id`,
    )
    .bind(userId)
    .all<{ product_id: string; expires_at: string | null; status: number }>()
  return results.map((r) => ({ productId: r.product_id, renewsAt: r.expires_at, status: r.status }))
}
