/**
 * The one answer to "may this person write", asked on the app's own sign-in hosts only and never at the old address,
 * where Cloudflare Access decides who is let in. The guard in the API middleware reads `entitled` and nothing else,
 * and the status answer carries the whole object to the page.
 *
 * The type is the subscription's eight states. This body knows only the free mark: a person with `free_reason` is
 * `free` and entitled, and everyone else is `lapsed` and not. The purchase work replaces the body; the signature, the
 * type and every caller stay. It reads D1 only and takes no settings, so the site and the capture Worker, which are
 * configured apart, cannot disagree. A failed read throws and is never answered with a default.
 */
import { createD1UserRepository } from '../adapters/d1UserRepository'
import { storedTimeMs } from '../storedTime'

export interface Entitlement {
  state: 'free' | 'trial' | 'paying' | 'renewing' | 'grace' | 'billing_retry' | 'lapsed' | 'refunded'
  /** May write. The only field the guard reads. */
  entitled: boolean
  /** End of the current paid or free period, or of grace; null when there is none. */
  until: string | null
  /** Auto-renew is on. */
  renews: boolean
  productId: string | null
  /** When the account may be removed, if not entitled: 90 days after `not_entitled_since`. */
  removeAfter: string | null
}

const REMOVE_AFTER_MS = 90 * 24 * 60 * 60 * 1000

export async function getEntitlement(
  db: D1Database,
  userId: number,
  // The purchase work's body decides by the clock; the free mark does not.
  _now: Date = new Date(),
): Promise<Entitlement> {
  const user = await createD1UserRepository({ DB: db }).findUser(userId)
  if (!user) throw new Error(`entitlement: person ${userId} has no row`)
  if (user.freeReason !== null) {
    return { state: 'free', entitled: true, until: null, renews: false, productId: null, removeAfter: null }
  }
  const since = storedTimeMs(user.notEntitledSince)
  return {
    state: 'lapsed',
    entitled: false,
    until: null,
    renews: false,
    productId: null,
    removeAfter: Number.isNaN(since) ? null : new Date(since + REMOVE_AFTER_MS).toISOString(),
  }
}

/**
 * The statement that keeps `users.not_entitled_since` true to `entitlement`: cleared while entitled, and set to
 * `endedAt`, the moment access ended, when not entitled and not already set. A write of a store's answer builds it
 * through this, in the same batch, so the column is worked out in one place.
 */
export function clockStatement(
  db: D1Database,
  userId: number,
  entitlement: Pick<Entitlement, 'entitled'>,
  endedAt: Date,
): D1PreparedStatement {
  return entitlement.entitled
    ? db
        .prepare('UPDATE users SET not_entitled_since = NULL WHERE id = ? AND not_entitled_since IS NOT NULL')
        .bind(userId)
    : db
        .prepare('UPDATE users SET not_entitled_since = ? WHERE id = ? AND not_entitled_since IS NULL')
        .bind(endedAt.toISOString(), userId)
}

/** Reads the person's entitlement and brings their clock in line with it. */
export async function refreshClock(
  db: D1Database,
  userId: number,
  now: Date = new Date(),
): Promise<Entitlement> {
  const entitlement = await getEntitlement(db, userId, now)
  await clockStatement(db, userId, entitlement, now).run()
  return entitlement
}
