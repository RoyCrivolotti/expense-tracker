/**
 * Apple's answers as the store routes take them: whether a transaction is one Keel sells, and Apple's answer about a
 * subscription in the shape `writeAppleAnswer` stores. The free month is Apple's `offerType` 1 on the latest
 * transaction, read by the Apple client, so nothing here looks inside a signed payload.
 */
import type { AppleStoreSettings } from '../apple/appleStore'
import type {
  AppleLastTransaction,
  AppleStoreApi,
  AppleSubscriptionStatus,
  AppleTransaction,
} from '../apple/appleStoreApi'
import { instantMs } from '../entitlement/instant'
import type { AppleAnswer } from '../entitlement/writeAppleAnswer'

/** Apple's `offerType` for an introductory offer, which is how the free month is sold. */
const INTRODUCTORY_OFFER = 1

/** Why a transaction Apple confirmed is not one Keel takes, as the code the claim answers with; null when it is. */
export function foreignField(
  transaction: AppleTransaction,
  settings: AppleStoreSettings,
): string | null {
  if (transaction.bundleId !== settings.bundleId) return 'other_app'
  if (!settings.productIds.includes(transaction.productId)) return 'other_product'
  // The client never asks the sandbox while the setting is off; one line keeps a sandbox answer out if one came anyway.
  if (transaction.environment === 'Sandbox' && !settings.acceptSandbox) return 'sandbox_off'
  if (transaction.inAppOwnershipType !== 'PURCHASED') return 'not_purchased'
  return null
}

export function storedAnswer(last: AppleLastTransaction): AppleAnswer {
  return { ...last, inIntroOffer: last.transaction.offerType === INTRODUCTORY_OFFER }
}

/**
 * Apple's answer about the subscription as the claimed transaction alone tells it, stored when the full answer
 * (`latestAnswer`) cannot be had. Auto-renew is not in a transaction, so it is taken as on: a row that may still be
 * charged is the safe side for a caller deciding whether to remove someone, and the next answer replaces it.
 */
export function answerFromTransaction(
  transaction: AppleTransaction,
  now: Date,
): AppleAnswer {
  const { originalTransactionId, expiresDate, revocationDate, productId, signedDate } = transaction
  const status: AppleSubscriptionStatus =
    revocationDate !== null ? 5 : expiresDate !== null && expiresDate > now.getTime() ? 1 : 2
  return storedAnswer({
    originalTransactionId,
    status,
    transaction,
    renewal: {
      originalTransactionId,
      autoRenewStatus: 1,
      autoRenewProductId: productId,
      gracePeriodExpiresDate: null,
      isInBillingRetryPeriod: false,
      signedDate,
    },
  })
}

/**
 * Apple's full answer about one subscription (Get All Subscription Statuses), asked of the environment it lives in,
 * or null when Apple's answer does not hold it or holds a transaction Keel does not take. Apple's failures are thrown.
 */
export async function latestAnswer(
  apple: AppleStoreApi,
  originalTransactionId: string,
  environment: AppleTransaction['environment'],
  settings: AppleStoreSettings,
): Promise<AppleAnswer | null> {
  const statuses = await apple.getAllSubscriptionStatuses(originalTransactionId, { environment })
  const last = statuses.groups
    .flatMap((group) => group.lastTransactions)
    .find((entry) => entry.originalTransactionId === originalTransactionId)
  if (last === undefined || foreignField(last.transaction, settings) !== null) return null
  return storedAnswer(last)
}

/**
 * Whether the holder's last period before `purchase` of the same subscription was refunded, and as which transaction;
 * `refunded` is null when it was not. It is read from Apple's transaction history, which tells each period as it stands
 * now: the statuses hold only the latest purchase, and a notice may not have been sent yet. Null when the history does not
 * hold the period Keel does.
 *
 * Keel may be behind, so the last period is looked for from the held one on, the one ending at `expiresAt`: it is the
 * latest that carries a tag of the holder's, or else the held one. A change of plan ends a period early and starts another,
 * so one that was replaced is followed to the next. When `purchase` is what replaced it, the period was running. A refund
 * that came once the next period had begun ended nothing: the subscription had gone on.
 */
export async function holdersLastPeriod(
  apple: AppleStoreApi,
  holder: { expiresAt: string | null; tags: ReadonlySet<string> },
  purchase: AppleTransaction,
  settings: AppleStoreSettings,
): Promise<{ refunded: AppleTransaction | null } | null> {
  const { originalTransactionId, environment, purchaseDate } = purchase
  const history = await apple.getTransactionHistory(
    { transactionId: originalTransactionId, purchasedBefore: purchaseDate },
    { environment },
  )
  // One that changed while the pages were read comes twice, and the later signed is how it stands.
  const latest = new Map(history.sort((a, b) => a.signedDate - b.signedDate).map((t) => [t.transactionId, t]))
  const periods = [...latest.values()]
    .filter((t) => t.originalTransactionId === originalTransactionId && foreignField(t, settings) === null)
    .sort((a, b) => a.purchaseDate - b.purchaseDate)
  const held = periods.findIndex((t) => t.expiresDate === instantMs(holder.expiresAt))
  if (held < 0) return null
  const tagged = periods.findLastIndex((t) => holder.tags.has(t.appAccountToken?.toLowerCase() ?? ''))
  const last = periods.slice(Math.max(held, tagged)).find((t) => !t.isUpgraded)
  if (last === undefined || last.revocationDate === null) return { refunded: null }
  const next = periods.find((t) => t.purchaseDate > last.purchaseDate) ?? purchase
  return { refunded: last.revocationDate < next.purchaseDate ? last : null }
}

/**
 * The refund of a period as the answer to store, dated just before `purchase`, which came after it. Apple signs its history
 * when asked, so later than its answer about `purchase`, and by that date the refund would pass for the newer of the two
 * and stay on the row of the one who bought.
 */
export function refundAnswer(
  refunded: AppleTransaction,
  purchase: AppleTransaction,
  now: Date,
): AppleAnswer {
  return answerFromTransaction({ ...refunded, signedDate: purchase.purchaseDate - 1 }, now)
}
