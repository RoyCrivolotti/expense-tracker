/**
 * The one answer to "may this person write", asked on the app's own sign-in hosts only and never at the old address,
 * where Cloudflare Access decides who is let in. The guard in the API middleware reads `entitled` and nothing else,
 * and the status answer carries the whole object to the page.
 *
 * It reads D1 only, never Apple, and takes no settings, so the site and the capture Worker, which are configured
 * apart, cannot disagree: the person's row first, which settles a free person without reading their subscriptions,
 * then their `apple_subscriptions` rows, from which `decideEntitlement` works out the state. A failed read, a missing
 * table or a person with no row throws and is never answered with a default.
 */
import type { User } from '#src/domain/users.ts'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import { accessEndedAt, decideEntitlement, withClock, type DecisionInput, type StoredSubscription } from './decide'
import { listSubscriptions } from './subscriptionRepository'

export interface Entitlement {
  state:
    | 'free'
    | 'free_month'
    | 'free_month_over'
    | 'trial'
    | 'paying'
    | 'renewing'
    | 'grace'
    | 'billing_retry'
    | 'lapsed'
    | 'refunded'
  /** May write. The only field the guard reads. */
  entitled: boolean
  /** End of the current paid or free period, or of grace; for `free_month_over` the day the free month ended. */
  until: string | null
  /** Auto-renew is on. */
  renews: boolean
  productId: string | null
  /** When the account may be removed, if not entitled: 90 days after `not_entitled_since`. */
  removeAfter: string | null
}

export async function getEntitlement(
  db: D1Database,
  userId: number,
  now: Date = new Date(),
): Promise<Entitlement> {
  return decideEntitlement(await decisionInput(db, userId), now)
}

/** What the decision needs, read from D1. A free person's subscriptions are not read. */
async function decisionInput(
  db: D1Database,
  userId: number,
): Promise<DecisionInput> {
  const user = await createD1UserRepository({ DB: db }).findUser(userId)
  if (!user) throw new Error(`entitlement: person ${userId} has no row`)
  return decisionInputOf(user, user.freeReason === null ? await listSubscriptions(db, userId) : [])
}

/** What the decision reads of a person's row, beside their subscriptions. Every caller builds its input here. */
export function decisionInputOf(
  user: Pick<User, 'freeReason' | 'notEntitledSince' | 'freeMonthBeganAt'>,
  subscriptions: StoredSubscription[],
): DecisionInput {
  return {
    free: user.freeReason,
    notEntitledSince: user.notEntitledSince,
    freeMonthBeganAt: user.freeMonthBeganAt,
    subscriptions,
  }
}

/**
 * The statement that keeps `users.not_entitled_since` true to `entitlement`: cleared while entitled, and set to the
 * moment access ended (`accessEndedAt`: the `until` that passed, else `now`) when not entitled and not already set.
 * Every write of a store's answer builds it through this, in the same batch, so the column is worked out in one place.
 */
export function clockStatement(
  db: D1Database,
  userId: number,
  entitlement: Pick<Entitlement, 'entitled'> & Partial<Pick<Entitlement, 'until'>>,
  now: Date,
): D1PreparedStatement {
  return entitlement.entitled
    ? db
        .prepare('UPDATE users SET not_entitled_since = NULL WHERE id = ? AND not_entitled_since IS NOT NULL')
        .bind(userId)
    : db
        .prepare('UPDATE users SET not_entitled_since = ? WHERE id = ? AND not_entitled_since IS NULL')
        .bind(accessEndedAt(entitlement, now).toISOString(), userId)
}

/** Reads the person's entitlement, brings their clock in line with it, and answers the entitlement as it then reads. */
export async function refreshClock(
  db: D1Database,
  userId: number,
  now: Date = new Date(),
): Promise<Entitlement> {
  const input = await decisionInput(db, userId)
  const entitlement = decideEntitlement(input, now)
  await clockStatement(db, userId, entitlement, now).run()
  return withClock(entitlement, input, now)
}
