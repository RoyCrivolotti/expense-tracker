/**
 * What deleting an account does not stop, and only the person can: the delete screen says so before and after. It is read
 * before the removal, which deletes the rows that say it.
 */
import { renewingWithTests, type StillRenewing } from '../entitlement/subscriptionRepository'

export interface LeftToThem {
  /** Their subscriptions that Apple goes on renewing, test purchases included. */
  renewing: StillRenewing[]
  /** Whether a Shortcut on their phone may go on sending to Keel: they have a capture key, or used one that was revoked. */
  captureKey: boolean
}

export async function leftToThem(
  db: D1Database,
  userId: number,
  owner: string,
): Promise<LeftToThem> {
  const [renewing, key] = await Promise.all([
    renewingWithTests(db, userId),
    db
      .prepare(
        'SELECT 1 AS found FROM capture_keys WHERE owner = ? AND (revoked_at IS NULL OR last_used_at IS NOT NULL) LIMIT 1',
      )
      .bind(owner)
      .first(),
  ])
  return { renewing, captureKey: key !== null }
}
