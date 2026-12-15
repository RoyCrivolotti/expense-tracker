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
