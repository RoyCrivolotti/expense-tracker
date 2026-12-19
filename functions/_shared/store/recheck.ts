/**
 * Asking Apple again about a subscription Keel holds, and storing the answer for the person who holds it. A claim, a
 * refresh and a notice from the App Store all store Apple's full answer through here and nowhere else
 * (`recheck.test.ts` holds that), because one answer must not be stored for the holder: the one a new buyer has yet to
 * claim.
 *
 * The same Apple account can subscribe again, once its subscription has ended, from another Keel sign-in. If Apple keeps
 * the subscription's id, Apple's answer is then about the new purchase while the row is still the first sign-in's.
 * Stored there, it would make that row active, an active row never moves, and the one who paid would be refused for
 * good. So it is left: the buyer's claim asks Apple itself, and moves the row.
 *
 * A refund lets the same Apple account subscribe again at once, and the new purchase can reach Keel before any word of
 * the refund does. Apple's answer is about the new purchase by then and no longer tells of the refund, so whose a purchase
 * made inside another person's period is, is decided from that period as Apple tells it now (`bindingOfTagged`).
 */
import type { AppleStoreSettings } from '../apple/appleStore'
import type { AppleEnvironment, AppleStoreApi, AppleTransaction } from '../apple/appleStoreApi'
import type { Entitlement } from '../entitlement/entitlement'
import { instantMs } from '../entitlement/instant'
import { NotThisPersonsSubscription, writeAppleAnswer } from '../entitlement/writeAppleAnswer'
import { bindingFor, storedForBinding, type Binding, type StoredForBinding } from './bindSubscription'
import { holdersLastPeriod, latestAnswer, refundAnswer } from './storeAnswers'
import { personOfTag, tagsOf } from './storeTokens'

export interface HeldSubscription {
  originalTransactionId: string
  environment: AppleEnvironment
  holder: number
}

export type Recheck =
  /** Stored, or not because the row holds an answer signed at the same time or later. */
  | { outcome: 'stored' | 'already-newer'; entitlement: Entitlement }
  /** Apple's answer does not hold the subscription, or holds a purchase Keel does not take. Nothing is written. */
  | { outcome: 'not-held'; entitlement: null }
  /** The answer is about a purchase another person has yet to claim. Nothing is written. */
  | { outcome: 'left-for-buyer'; entitlement: null }

/** Throws what `latestAnswer` and `writeAppleAnswer` throw: Apple's failures, and a row that left its holder meanwhile. */
export async function recheckWithApple(
  db: D1Database,
  apple: AppleStoreApi,
  held: HeldSubscription,
  settings: AppleStoreSettings,
  now: Date,
): Promise<Recheck> {
  const answer = await latestAnswer(apple, held.originalTransactionId, held.environment, settings)
  if (answer === null) return { outcome: 'not-held', entitlement: null }
  if (await isForAnotherBuyer(db, apple, held.holder, answer.transaction, settings, now)) {
    return { outcome: 'left-for-buyer', entitlement: null }
  }
  const { stored, entitlement } = await writeAppleAnswer(db, held.holder, answer, now)
  return { outcome: stored ? 'stored' : 'already-newer', entitlement }
}

/**
 * Whether the purchase carries the tag of another person whose claim would move the row, by the claim's own rule. Any
 * other answer with someone else's tag is the holder's: a row still active that another sign-in changed the plan of has
 * to keep being brought up to date.
 */
async function isForAnotherBuyer(
  db: D1Database,
  apple: AppleStoreApi,
  holder: number,
  transaction: AppleTransaction,
  settings: AppleStoreSettings,
  now: Date,
): Promise<boolean> {
  const buyer = await personOfTag(db, transaction.appAccountToken)
  if (buyer === null || buyer === holder) return false
  return (await bindingOfTagged(db, apple, buyer, transaction, settings, now)).kind === 'move'
}

/**
 * Whose `purchase` is, when it carries `buyer`'s tag, by the claim's rule. Made while Keel takes another person's period
 * as running, or before it would have ended, it is either a new purchase after a refund or a change of plan, and the row
 * can be behind either way, so Apple is asked how the holder's last period stands. A refund Keel has not heard of is stored for the
 * holder first, whose access it ended. Without one the purchase is the holder's, even when the row says refunded: Apple
 * took that back. Apple's failures are thrown, and nothing is decided then: the wrong answer could not be undone.
 */
export async function bindingOfTagged(
  db: D1Database,
  apple: AppleStoreApi,
  buyer: number,
  purchase: AppleTransaction,
  settings: AppleStoreSettings,
  now: Date,
): Promise<Binding> {
  const byTheRule = (stored: StoredForBinding | null) =>
    bindingFor({ caller: buyer, tagPerson: buyer, stored, transaction: purchase, now })
  const stored = await storedForBinding(db, purchase.originalTransactionId)
  const asStored = byTheRule(stored)
  if (!isAnothersAndOlder(stored, buyer, purchase)) return asStored
  const { expiresAt, revokedAt } = stored.subscription
  if (asStored.kind === 'move' && purchase.purchaseDate >= instantMs(expiresAt)) return asStored

  const holder = { expiresAt, tags: await tagsOf(db, stored.holder) }
  const period = await holdersLastPeriod(apple, holder, purchase, settings)
  if (period === null) return asStored
  const { refunded } = period
  if (refunded === null) return { kind: 'elsewhere' }
  if (refunded.revocationDate === instantMs(revokedAt)) return asStored
  try {
    await writeAppleAnswer(db, stored.holder, refundAnswer(refunded, purchase, now), now)
  } catch (e) {
    // It left its holder while Apple was asked: the row read next says whose it is.
    if (!(e instanceof NotThisPersonsSubscription)) throw e
  }
  return byTheRule(await storedForBinding(db, purchase.originalTransactionId))
}

/** Whether the row is another existing person's and Apple's answer in it is from before `purchase` was made. */
function isAnothersAndOlder(
  stored: StoredForBinding | null,
  buyer: number,
  { purchaseDate }: AppleTransaction,
): stored is StoredForBinding & { holder: number } {
  return (
    stored !== null &&
    stored.holder !== null &&
    stored.holderExists &&
    stored.holder !== buyer &&
    purchaseDate > instantMs(stored.appleSignedAt)
  )
}
