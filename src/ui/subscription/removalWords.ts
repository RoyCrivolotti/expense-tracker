/**
 * What the card says of the day a ledger may be removed, shown only while the daily removal is switched on
 * (`useStanding`). Someone whose payment failed has a subscription already: what keeps the ledger is Apple taking it.
 */
import { daysUntil, type Barred } from './standing'
import { nthOf } from './subscriptionDays'
import type { Act, CardWords, Place } from './subscriptionWords'

/** Subscribing, as the place allows: the plans in the app, and where to buy them in a browser. */
export const buy = (place: Place): Act => (place.inApp ? 'subscribe' : 'subscribed')

const daysWord = (n: number) => (n === 1 ? '1 day' : `${n} days`)

const SUBSCRIBED_BY_THEN = 'If you haven’t subscribed by then, your data will be deleted.'
const PAYMENT_BY_THEN = 'If Apple still can’t take your payment by then, your data will be deleted.'

/** The day the ledger is kept until, and what keeps it: a subscription, or Apple taking a payment that failed. */
export const keepsUntil = (
  removeAfter: string,
  paying = false,
): string => `Keel keeps your ledger until ${nthOf(removeAfter)}. ${paying ? PAYMENT_BY_THEN : SUBSCRIBED_BY_THEN}`

export function removalCard(
  barred: Barred,
  removeAfter: string,
  now: number,
  place: Place,
): CardWords {
  // Someone whose payment failed has a subscription already: what keeps the ledger is Apple taking the payment.
  const paying = barred.why === 'payment-failed'
  const fix: Act = paying ? 'manage' : buy(place)
  const days = daysUntil(removeAfter, now)
  if (days > 0)
    return {
      title: `Keel keeps your ledger until ${nthOf(removeAfter)}`,
      text: `That’s in ${daysWord(days)}. ${paying ? PAYMENT_BY_THEN : SUBSCRIBED_BY_THEN} You can export your payments first.`,
      acts: [fix, 'export'],
      warn: true,
    }
  const keep = paying
    ? 'Update how you pay in your Apple account to keep it'
    : place.inApp
      ? 'Subscribe to keep it'
      : 'Subscribe in the Keel iPhone app to keep it'
  return {
    title: 'Your data can be deleted any day now',
    text: `Keel kept your ledger until ${nthOf(removeAfter)}. ${keep}, or export your payments first.`,
    acts: [fix, 'export'],
    warn: true,
  }
}
