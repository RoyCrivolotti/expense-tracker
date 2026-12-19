/**
 * Tying a subscription Apple confirmed to the person who claims it. Who may have it is decided from Apple's answer
 * alone: the tag the purchase carries (`appAccountToken`), the subscription's id, its purchase date. The request that
 * asked carries only a transaction id.
 *
 * The rule, by Apple's `originalTransactionId`:
 * - the purchase carries another existing person's tag: not the caller's;
 * - no tag, or one in no row of `store_tokens`, or one whose person was removed: untagged;
 * - no stored row: bound to the caller;
 * - a row already the caller's: nothing to bind;
 * - a row whose person is NULL or gone: bound to the caller;
 * - another existing person's row that is not entitled, claimed by a purchase carrying the caller's own tag and made
 *   after that row ended, by its expiry or by a refund before it: moved to the caller (the same Apple account
 *   subscribing again from another sign-in);
 * - any other row of another existing person: not the caller's.
 *
 * The bind is one statement, so two claims at once cannot both win, and it runs in one batch with the caller's clock.
 */
import type { AppleTransaction } from '../apple/appleStoreApi'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import { decideEntitlement, type StoredSubscription } from '../entitlement/decide'
import { clockStatement, refreshClock } from '../entitlement/entitlement'
import { instantMs } from '../entitlement/instant'
import {
  appleAnswerStatement,
  listSubscriptions,
  subscriptionHolder,
  type AppleAnswerRow,
} from '../entitlement/subscriptionRepository'
import { answerRow, type AppleAnswer } from '../entitlement/writeAppleAnswer'

/** A stored subscription as the rule reads it. */
export interface StoredForBinding {
  holder: number | null
  /** Whether the holder still has a `users` row; false for NULL too. */
  holderExists: boolean
  appleSignedAt: string
  subscription: StoredSubscription
}

export async function storedForBinding(
  db: D1Database,
  originalTransactionId: string,
): Promise<StoredForBinding | null> {
  const row = await db
    .prepare(
      `SELECT s.user_id, s.apple_signed_at, s.product_id, s.status, s.expires_at, s.grace_expires_at, s.auto_renew,
         s.in_intro_offer, s.revoked_at, EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id) AS holder_exists
       FROM apple_subscriptions s WHERE s.original_transaction_id = ?`,
    )
    .bind(originalTransactionId)
    .first<{
      user_id: number | null
      apple_signed_at: string
      product_id: string
      status: number
      expires_at: string | null
      grace_expires_at: string | null
      auto_renew: number
      in_intro_offer: number
      revoked_at: string | null
      holder_exists: number
    }>()
  if (row === null) return null
  return {
    holder: row.user_id,
    holderExists: row.holder_exists === 1,
    appleSignedAt: row.apple_signed_at,
    subscription: {
      originalTransactionId,
      productId: row.product_id,
      status: row.status,
      expiresAt: row.expires_at,
      graceExpiresAt: row.grace_expires_at,
      autoRenew: row.auto_renew,
      inIntroOffer: row.in_intro_offer,
      revokedAt: row.revoked_at,
    },
  }
}

export type Binding =
  /** The row is already the caller's. */
  | { kind: 'held' }
  /** No row (`over` null), or one that is nobody's: the caller gets it. */
  | { kind: 'bind'; over: StoredForBinding | null }
  /** Another person's lapsed row, paid for again by the caller: it moves, if it is still as it was read. */
  | { kind: 'move'; from: StoredForBinding }
  /** Someone else's. */
  | { kind: 'elsewhere' }

/** The rule above, over what was read. `tagPerson` is the person of the purchase's tag (`personOfTag`). */
export function bindingFor(input: {
  caller: number
  tagPerson: number | null
  stored: StoredForBinding | null
  transaction: Pick<AppleTransaction, 'purchaseDate'>
  now: Date
}): Binding {
  const { caller, tagPerson, stored, transaction, now } = input
  if (tagPerson !== null && tagPerson !== caller) return { kind: 'elsewhere' }
  if (stored === null) return { kind: 'bind', over: null }
  if (stored.holder === caller) return { kind: 'held' }
  if (stored.holder === null || !stored.holderExists) return { kind: 'bind', over: stored }
  const lapsed = !decideEntitlement({ free: null, notEntitledSince: null, subscriptions: [stored.subscription] }, now)
    .entitled
  if (tagPerson === caller && lapsed && transaction.purchaseDate > endedAt(stored.subscription)) {
    return { kind: 'move', from: stored }
  }
  return { kind: 'elsewhere' }
}

/**
 * When what was paid for ended: at the expiry, or at the refund when that came first (a period already over can be
 * refunded too). A date that cannot be read is NaN, and no purchase date is after it.
 */
function endedAt({ expiresAt, revokedAt }: StoredSubscription): number {
  return Math.min(instantMs(expiresAt), revokedAt === null ? Infinity : instantMs(revokedAt))
}

/**
 * The bind, as one statement. The insert runs only while the caller has a `users` row, so a person being removed
 * cannot be given a subscription. On a row that exists, `user_id` changes only when the stored one is NULL or names
 * nobody, or, for a move, when the row is still the one read: the same person, the same answer (`apple_signed_at`,
 * which any newer answer replaces) and the same expiry. A renewal written in between makes the move change nothing.
 */
function bindStatement(
  db: D1Database,
  caller: number,
  row: AppleAnswerRow,
  move: StoredForBinding | null,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         grace_expires_at, auto_renew, in_intro_offer, revoked_at, apple_signed_at, checked_at, bound_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2)
       ON CONFLICT (original_transaction_id) DO UPDATE SET user_id = excluded.user_id, bound_at = excluded.bound_at
       WHERE apple_subscriptions.user_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = apple_subscriptions.user_id)
         OR (?13 IS NOT NULL AND apple_subscriptions.user_id = ?13 AND apple_subscriptions.apple_signed_at = ?14
           AND apple_subscriptions.expires_at IS ?15)`,
    )
    .bind(
      row.originalTransactionId,
      caller,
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
      move?.holder ?? null,
      move?.appleSignedAt ?? null,
      move?.subscription.expiresAt ?? null,
    )
}

/**
 * Binds the subscription to the caller (`bind` or `move`) in one batch with the caller's clock, worked out with the
 * row counted as theirs. A new row is inserted holding Apple's answer from the claimed transaction; a row that existed
 * keeps its data through the bind, which changes only who holds it, so Apple's answer follows it in the batch, and
 * changes the row only once it is the caller's and only if newer. (Run over no row, that statement would insert one
 * for a caller the bind refused.) Then reads the row back: true when it is the caller's. When it is not, the clock,
 * set for a row the caller did not get, is worked out again from what is stored.
 */
export async function bindToCaller(
  db: D1Database,
  caller: number,
  answer: AppleAnswer,
  binding: Extract<Binding, { kind: 'bind' | 'move' }>,
  now: Date,
): Promise<boolean> {
  const row = answerRow(answer, now)
  const users = createD1UserRepository({ DB: db })
  const user = await users.findUser(caller)
  if (!user) return false
  const mine = await listSubscriptions(db, caller)
  const input = { free: user.freeReason, notEntitledSince: user.notEntitledSince, subscriptions: withRow(mine, row) }
  const existed = binding.kind === 'move' || binding.over !== null
  const from = binding.kind === 'move' ? binding.from : null
  const fromClock = from === null ? null : await previousHolderClock(db, from, now)
  await db.batch([
    bindStatement(db, caller, row, from),
    ...(existed ? [appleAnswerStatement(db, caller, row)] : []),
    clockStatement(db, caller, decideEntitlement(input, now), now),
    ...(fromClock === null ? [] : [fromClock]),
  ])
  const holder = (await subscriptionHolder(db, row.originalTransactionId))?.userId ?? null
  if (holder === caller) return true
  await putClocksRight(db, caller, holder === from?.holder ? holder : null, now)
  return false
}

/**
 * After a bind that did not give the caller the row, the clocks the batch set for it are worked out again from what is
 * stored: the caller's, if they still exist, and, when a move did not happen because the row changed in between (a
 * renewal), the first sign-in's, which keeps the row.
 */
async function putClocksRight(
  db: D1Database,
  caller: number,
  keptBy: number | null,
  now: Date,
): Promise<void> {
  if (await createD1UserRepository({ DB: db }).findUser(caller)) await refreshClock(db, caller, now)
  if (keptBy !== null) await refreshClock(db, keptBy, now)
}

/**
 * The clock of the person a lapsed row moves away from, for the move's batch. Their access ended when that row ended
 * (or a later row of theirs did), not when it moved, so the clock is worked out from their rows as they were read, the
 * moved one included: a clock already running is left alone, and an empty one starts at that end. Without it an empty
 * clock would stay empty on someone who holds no subscription and is not entitled. Null when they have no row.
 */
async function previousHolderClock(
  db: D1Database,
  from: StoredForBinding,
  now: Date,
): Promise<D1PreparedStatement | null> {
  const holder = from.holder as number
  const person = await createD1UserRepository({ DB: db }).findUser(holder)
  if (!person) return null
  const subscriptions = await listSubscriptions(db, holder)
  const input = { free: person.freeReason, notEntitledSince: person.notEntitledSince, subscriptions }
  return clockStatement(db, holder, decideEntitlement(input, now), now)
}

function withRow(
  rows: StoredSubscription[],
  row: AppleAnswerRow,
): StoredSubscription[] {
  const { originalTransactionId, productId, status, expiresAt, graceExpiresAt, autoRenew, inIntroOffer, revokedAt } =
    row
  return [
    ...rows.filter((s) => s.originalTransactionId !== originalTransactionId),
    { originalTransactionId, productId, status, expiresAt, graceExpiresAt, autoRenew, inIntroOffer, revokedAt },
  ]
}
