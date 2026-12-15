/**
 * The one way Apple's answer about a subscription is stored: the claim, a notification, a refresh and the daily sweep
 * all come through here. It stores the answer only if it is newer than the one held, and in the same batch keeps the
 * person's clock (`users.not_entitled_since`) true to the entitlement the stored rows then give, built by the same
 * `clockStatement` that `refreshClock` runs, so the two never work the column out differently.
 *
 * Apple's dates are milliseconds and are written only through `isoFromAppleMs`.
 */
import type { AppleLastTransaction } from '../apple/appleStoreApi'
import { createD1UserRepository } from '../adapters/d1UserRepository'
import { decideEntitlement, withClock, type StoredSubscription } from './decide'
import { clockStatement, refreshClock, type Entitlement } from './entitlement'
import { isoFromAppleMs } from './instant'
import {
  appleAnswerStatement,
  isNewerAnswer,
  listSubscriptions,
  subscriptionHolder,
  type AppleAnswerRow,
} from './subscriptionRepository'

/** Apple's own answer about one subscription, from Get All Subscription Statuses, and what led Keel to ask. */
export interface AppleAnswer extends AppleLastTransaction {
  /** The latest transaction is an introductory offer (Apple's `offerType` 1): the free month. */
  inIntroOffer: boolean
  /** The notification that led to the check, if one did. */
  notice?: { type: string; subtype: string | null; signedDate: number } | undefined
}

export interface WrittenAnswer {
  /** Whether the row now holds this answer. False when the one this person holds was signed at the same time or later. */
  stored: boolean
  /** The person's entitlement once the batch has run, clock included. */
  entitlement: Entitlement
}

/**
 * A subscription Keel does not hold yet is bound to `userId`; whether this person may have it is the caller's to
 * decide first. One already held is never moved. Throws, writing nothing, when the subscription is held for another
 * person or for nobody, when the answer's parts name different subscriptions or carry a date Apple could not send,
 * and on any read that fails. When another person binds the subscription while this runs, it throws the same refusal
 * once the person's clock is put right.
 */
export async function writeAppleAnswer(
  db: D1Database,
  userId: number,
  answer: AppleAnswer,
  now: Date = new Date(),
): Promise<WrittenAnswer> {
  const row = answerRow(answer, now)
  const user = await createD1UserRepository({ DB: db }).findUser(userId)
  if (!user) throw new Error(`apple answer: person ${userId} has no row`)
  const [held, mine] = await Promise.all([
    subscriptionHolder(db, row.originalTransactionId),
    listSubscriptions(db, userId),
  ])
  if (held && held.userId !== userId) throw notThisPersons(userId)

  const willStore = !held || isNewerAnswer(row.appleSignedAt, held.appleSignedAt)
  const subscriptions = willStore ? withRow(mine, row) : mine
  const input = { free: user.freeReason, notEntitledSince: user.notEntitledSince, subscriptions }
  const entitlement = decideEntitlement(input, now)
  const [written] = await db.batch([
    appleAnswerStatement(db, userId, row),
    clockStatement(db, userId, entitlement, now),
  ])
  const stored = (written?.meta.changes ?? 0) > 0
  if (stored === willStore) return { stored, entitlement: withClock(entitlement, user.notEntitledSince, now) }

  // A write that raced this one made the batch disagree with what was read: the clock is worked out again from what
  // is stored, and a subscription someone else now holds is refused rather than reported as an older answer.
  const corrected = await refreshClock(db, userId, now)
  if ((await subscriptionHolder(db, row.originalTransactionId))?.userId !== userId) throw notThisPersons(userId)
  return { stored, entitlement: corrected }
}

/** The refusal when the subscription is held for someone else, or for nobody: a caller answers it as "not yours". */
export class NotThisPersonsSubscription extends Error {
  constructor(userId: number) {
    super(`apple answer: the subscription is not this person's (${userId})`)
    this.name = 'NotThisPersonsSubscription'
  }
}

function notThisPersons(userId: number): Error {
  return new NotThisPersonsSubscription(userId)
}

/** Apple's answer as the row holds it, its dates in the one format. Throws on parts that disagree or a date Apple could not send. */
export function answerRow(
  answer: AppleAnswer,
  now: Date,
): AppleAnswerRow {
  const { originalTransactionId, transaction, renewal, notice } = answer
  if (
    transaction.originalTransactionId !== originalTransactionId ||
    renewal.originalTransactionId !== originalTransactionId
  ) {
    throw new Error('apple answer: its parts name different subscriptions')
  }
  return {
    originalTransactionId,
    environment: transaction.environment,
    productId: transaction.productId,
    status: answer.status,
    expiresAt: isoOrNull(transaction.expiresDate),
    graceExpiresAt: isoOrNull(renewal.gracePeriodExpiresDate),
    autoRenew: renewal.autoRenewStatus === 1 ? 1 : 0,
    inIntroOffer: answer.inIntroOffer ? 1 : 0,
    revokedAt: isoOrNull(transaction.revocationDate),
    appleSignedAt: isoFromAppleMs(Math.max(transaction.signedDate, renewal.signedDate)),
    checkedAt: now.toISOString(),
    notice: notice ? { type: notice.type, subtype: notice.subtype, at: isoFromAppleMs(notice.signedDate) } : null,
  }
}

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : isoFromAppleMs(ms)
}

/** The person's rows with `row` stored, in the order `listSubscriptions` reads them. */
function withRow(
  rows: StoredSubscription[],
  row: AppleAnswerRow,
): StoredSubscription[] {
  const { originalTransactionId, productId, status, expiresAt, graceExpiresAt, autoRenew, inIntroOffer, revokedAt } =
    row
  const stored = {
    originalTransactionId,
    productId,
    status,
    expiresAt,
    graceExpiresAt,
    autoRenew,
    inIntroOffer,
    revokedAt,
  }
  return [...rows.filter((s) => s.originalTransactionId !== row.originalTransactionId), stored].sort((a, b) =>
    a.originalTransactionId < b.originalTransactionId ? -1 : 1,
  )
}
