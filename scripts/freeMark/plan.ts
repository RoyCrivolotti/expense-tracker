/** What giving or taking back the free mark does to one person, and the statement that does it. */
import { decideEntitlement } from '#functions/_shared/entitlement/decide.ts'
import { listSubscriptions } from '#functions/_shared/entitlement/subscriptionRepository.ts'
import { literal } from '#functions/_shared/sqlText.ts'
import { isCarriedOver, ownerOf, type User } from '#src/domain/users.ts'

/** The two columns this script writes. */
export interface Mark {
  freeReason: string | null
  notEntitledSince: string | null
}

export type Plan = { kind: 'refused' | 'nothing'; why: string } | { kind: 'change'; to: Mark; effect: string }

/** How much the person has stored, as the operator sees it before deciding. */
export async function ledgerSize(
  db: D1Database,
  user: User,
): Promise<string> {
  const owner = ownerOf(user)
  const tables = ['transactions', 'accounts', 'categories']
  const counts = tables.map((table) => `(SELECT count(*) FROM ${table} WHERE owner = ?) AS ${table}`)
  const row = await db
    .prepare(`SELECT ${counts.join(', ')}`)
    .bind(...tables.map(() => owner))
    .first<Record<string, number>>()
  return tables.map((table) => `${row?.[table]} ${table}`).join(', ')
}

/** What the request does to this person, decided from what was read and written nowhere. */
export async function planFor(
  db: D1Database,
  user: User,
  reason: string | null,
  now: Date,
): Promise<Plan> {
  if (reason !== null) {
    if (user.freeReason === reason && user.notEntitledSince === null) {
      return { kind: 'nothing', why: `Nothing to do: person ${user.id} already has this free mark.` }
    }
    return {
      kind: 'change',
      to: { freeReason: reason, notEntitledSince: null },
      effect: 'They may write, with no end date.',
    }
  }
  if (isCarriedOver(user)) {
    return {
      kind: 'refused',
      why: `Refused: person ${user.id} has a ledger from before the app had its own sign-in, whose mark is never taken back.`,
    }
  }
  if (user.freeReason === null) return { kind: 'nothing', why: `Nothing to do: person ${user.id} has no free mark.` }
  const without = {
    free: null,
    freeMonthBeganAt: user.freeMonthBeganAt,
    subscriptions: await listSubscriptions(db, user.id),
  }
  const stillEntitled = decideEntitlement({ ...without, notEntitledSince: null }, now).entitled
  const notEntitledSince = stillEntitled ? null : now.toISOString()
  const { state, removeAfter } = decideEntitlement({ ...without, notEntitledSince }, now)
  return {
    kind: 'change',
    to: { freeReason: null, notEntitledSince },
    effect: stillEntitled
      ? `They may still write, by their subscription (${state}).`
      : `They can no longer write, and the account may be removed from ${removeAfter}.`,
  }
}

/**
 * The write, made only if the row still holds what the plan was made from. Taking the mark back also needs that no
 * subscription was bound to the person or checked with Apple since `readAt`, since that could change what they have left.
 */
export function updateSql(
  user: User,
  to: Mark,
  readAt: Date,
): string {
  const since = literal(readAt.toISOString())
  const unchanged = [
    `id = ${literal(user.id)}`,
    `free_reason IS ${literal(user.freeReason)}`,
    `not_entitled_since IS ${literal(user.notEntitledSince)}`,
  ]
  if (to.freeReason === null) {
    unchanged.push(
      `NOT EXISTS (SELECT 1 FROM apple_subscriptions s WHERE s.user_id = users.id AND (s.bound_at > ${since} OR s.checked_at > ${since}))`,
    )
  }
  return (
    `UPDATE users SET free_reason = ${literal(to.freeReason)}, not_entitled_since = ${literal(to.notEntitledSince)} ` +
    `WHERE ${unchanged.join(' AND ')} RETURNING free_reason, not_entitled_since`
  )
}

export const shown = (mark: Mark): string =>
  `free_reason = ${literal(mark.freeReason)}, not_entitled_since = ${literal(mark.notEntitledSince)}`
