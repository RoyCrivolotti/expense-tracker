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
 */
import type { AppleStoreSettings } from '../apple/appleStore'
import type { AppleEnvironment, AppleStoreApi } from '../apple/appleStoreApi'
import type { Entitlement } from '../entitlement/entitlement'
import { writeAppleAnswer, type AppleAnswer } from '../entitlement/writeAppleAnswer'
import { bindingFor, storedForBinding } from './bindSubscription'
import { latestAnswer } from './storeAnswers'
import { personOfTag } from './storeTokens'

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
  if (await isForAnotherBuyer(db, held.holder, answer, now)) return { outcome: 'left-for-buyer', entitlement: null }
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
  holder: number,
  answer: AppleAnswer,
  now: Date,
): Promise<boolean> {
  const { transaction } = answer
  const buyer = await personOfTag(db, transaction.appAccountToken)
  if (buyer === null || buyer === holder) return false
  const stored = await storedForBinding(db, answer.originalTransactionId)
  return bindingFor({ caller: buyer, tagPerson: buyer, stored, transaction, now }).kind === 'move'
}
