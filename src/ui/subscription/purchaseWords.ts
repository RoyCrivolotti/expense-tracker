/**
 * What the page says of a purchase made from it, once the server has said what it is: the words Roy chose. Why the plans
 * did not open is said by the app, or by `storeWords.ts` when the app said nothing.
 */
export const CONFIRMING = 'Confirming your purchase…'
export const THANK_YOU = 'Thank you'
export const BACK = 'Your subscription is back'
export const UNCONFIRMED = {
  title: 'Apple has your purchase',
  text: 'Keel couldn’t confirm it yet, and goes on trying by itself. Don’t buy it again.',
} as const
/** After its last try by itself. */
export const UNCONFIRMED_STOPPED = 'Keel couldn’t confirm it. Don’t buy it again: try again later.'
export const TRY_NOW = 'Try now'
export const WAITING = {
  title: 'Waiting for approval',
  text: 'Your purchase has to be approved first. After that, everything works.',
} as const
/** Said under the card once "Waiting for approval" is closed, while the purchase has not come. */
export const STILL_WAITING = 'A purchase is waiting for approval.'
/** The server says the purchase is the person's, and that it does not let them write. */
export const NOT_RUNNING = {
  title: 'This subscription isn’t running',
  text: 'Apple says it has ended or was refunded. To add or change anything, subscribe again.',
} as const
export const ELSEWHERE = {
  title: 'This subscription is used by another Keel account',
  text: 'Your Apple account already has a Keel subscription, and it belongs to another Keel account. To use it, sign in to that one.',
} as const
export const OK = 'OK'
export const CLOSE = 'Close'
