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
