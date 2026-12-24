/**
 * Everything the screens say about the subscription, in one file, so that a test can hold every line as it was chosen.
 * Every date carries its year. In a browser nothing is sold: what would buy says where to buy instead, and names the
 * sign-in to use there.
 */
import { buy, keepsUntil, removalCard } from './removalWords'
import { nearRemoval, type Barred, type Standing } from './standing'
import { dayOf } from './subscriptionDays'

/** What a button does. The words for each are in `BUTTON`. */
export type Act = 'subscribe' | 'see-plans' | 'subscribed' | 'manage' | 'try-again' | 'export'

export const BUTTON: Readonly<Record<Act, string>> = {
  subscribe: 'Subscribe',
  'see-plans': 'See the plans',
  subscribed: 'I’ve subscribed',
  manage: 'Manage subscription',
  'try-again': 'Try again',
  export: 'Export',
}
/** The line has less room than the card. */
export const LINE_BUTTON: Readonly<Record<Act, string>> = { ...BUTTON, manage: 'Manage' }

/** Where the person is, which changes what can be offered. */
export interface Place {
  /** In the Keel iPhone app, which sells the plans. */
  inApp: boolean
  /** The sign-in the account was made with: the one to use in the app; `also`, the other one it has, which works too. */
  first: { provider: string; email: string | null; also?: string } | null
  /** Nothing is in the ledger yet: there is nothing to lose. */
  empty: boolean
}

export interface CardWords {
  title: string
  text: string
  acts: readonly Act[]
  /** A last line under the buttons. */
  small?: string
  /** A warning, drawn in the yellow box. */
  warn: boolean
}

export interface LineWords {
  text: string
  act: Act
}

const NAMES: Readonly<Record<string, string>> = { apple: 'Apple', google: 'Google' }

/**
 * Where to subscribe from a browser, and with which sign-in: no brackets when Apple shared no address. An account with both
 * sign-ins is told either works; one with neither (the review account) is told nothing it could not do.
 */
function signInThere(first: Place['first']): string {
  const name = first ? NAMES[first.provider] : undefined
  if (!name) return ''
  const which = first?.email ? `${name} (${first.email})` : name
  const other = first?.also ? NAMES[first.also] : undefined
  return other
    ? ` Sign in there with ${which} or ${other}, as you can here.`
    : ` Sign in there with ${which}, as you did here.`
}

const LOOK = 'You can still look at everything and export it.'
/** For an account with no free month and no subscription, in Roy's words. */
const WITHOUT = 'Keel is read-only without a subscription.'
const PAYMENT_TITLE = 'Apple couldn’t take your payment'

/** The first words of the reason the card gives, and how it ends: "subscribe" or "subscribe again". */
function reason(barred: Barred): { title: string; again: boolean } {
  switch (barred.why) {
    case 'month-over':
      return {
        title: barred.on ? `Your free month ended on ${dayOf(barred.on)}` : 'Your free month is over',
        again: false,
      }
    case 'ended':
      return { title: `Your subscription ended on ${dayOf(barred.on)}`, again: true }
    case 'refunded':
      return {
        title: barred.on
          ? `Apple refunded your subscription on ${dayOf(barred.on)}`
          : 'Apple refunded your subscription',
        again: true,
      }
    case 'never':
      return { title: 'You don’t have a subscription', again: false }
    case 'payment-failed':
      return { title: 'Keel is read-only because Apple couldn’t take your payment', again: false }
  }
}

/** The card for an account that may not write, before its last 30 days. */
function barredCard(
  barred: Barred,
  removeAfter: string | null,
  place: Place,
): CardWords {
  const small = removeAfter ? { small: keepsUntil(removeAfter, barred.why === 'payment-failed') } : {}
  if (barred.why === 'payment-failed')
    return {
      title: reason(barred).title,
      text: 'You can look and export. Update how you pay in your Apple account, and everything works again.',
      acts: ['manage'],
      ...small,
      warn: true,
    }
  const { title, again } = reason(barred)
  if (barred.why === 'never')
    return {
      title,
      text: place.inApp
        ? WITHOUT
        : `${WITHOUT.slice(0, -1)}, which you buy in the Keel iPhone app.${signInThere(place.first)}`,
      acts: [buy(place)],
      ...small,
      warn: false,
    }
  const subscribe = again ? 'subscribe again' : 'subscribe'
  const where = place.inApp ? '.' : ` in the Keel iPhone app.${signInThere(place.first)}`
  // An empty ledger has nothing to look at or to lose.
  if (barred.why === 'month-over' && place.empty)
    return { title, text: `To add anything, ${subscribe}${where}`, acts: [buy(place)], warn: false }
  return {
    title,
    text: `${LOOK} To add or change anything, ${subscribe}${where}`,
    acts: [buy(place)],
    ...small,
    warn: false,
  }
}

/** What the Dashboard says, or null when it says nothing. */
export function cardWords(
  standing: Standing,
  now: number,
  place: Place,
): CardWords | null {
  switch (standing.kind) {
    case 'quiet':
      return null
    case 'last-week':
      return {
        title: `Your free month ends on ${dayOf(standing.ends)}`,
        text: place.inApp
          ? 'After that you need a subscription to add or change anything.'
          : 'After that you need a subscription, which you buy in the Keel iPhone app.',
        acts: place.inApp ? ['see-plans'] : [],
        warn: true,
      }
    case 'grace':
      return {
        title: PAYMENT_TITLE,
        text: `Everything still works until ${dayOf(standing.until)}. Before then, update how you pay in your Apple account.`,
        acts: ['manage'],
        warn: true,
      }
    case 'cant-check':
      return {
        title: 'Keel can’t check your subscription right now',
        text: 'Until it can, you can look but not add or change anything. Nothing is lost.',
        acts: ['try-again'],
        warn: true,
      }
    case 'barred': {
      const { barred, removeAfter } = standing
      // An empty ledger has nothing to remove.
      const removal = place.empty ? null : removeAfter
      return removal && nearRemoval(removal, now)
        ? removalCard(barred, removal, now, place)
        : barredCard(barred, removal, place)
    }
  }
}

/** The one line every other screen says, or null where only the Dashboard speaks: while everything still works. */
export function lineWords(standing: Standing): LineWords | null {
  switch (standing.kind) {
    case 'quiet':
    case 'last-week':
    case 'grace':
      return null
    case 'cant-check':
      return { text: 'Keel can’t check your subscription.', act: 'try-again' }
    case 'barred':
      switch (standing.barred.why) {
        case 'month-over':
          return { text: 'Your free month is over.', act: 'subscribe' }
        case 'ended':
          return { text: 'Your subscription has ended.', act: 'subscribe' }
        case 'refunded':
          return { text: 'Apple refunded your subscription.', act: 'subscribe' }
        case 'payment-failed':
          return { text: `${PAYMENT_TITLE}.`, act: 'manage' }
        case 'never':
          return { text: 'You don’t have a subscription.', act: 'subscribe' }
      }
  }
}

/** [I've subscribed] found nothing: what to check, with the sign-in to use in the app. */
export function nothingFound(first: Place['first']): readonly [string, string] {
  const name = first ? NAMES[first.provider] : undefined
  const other = first?.also ? NAMES[first.also] : undefined
  const one = name ? (first?.email ? ` with ${name} (${first.email})` : ` with ${name}`) : ''
  const which = name && other ? `${one} or ${other}` : one
  return [
    'No subscription found for this account yet.',
    `Check that the iPhone app is signed in${which} too, then try again.`,
  ]
}

/** [I've subscribed] had no answer from Keel. */
export const UNREACHABLE = 'Can’t reach Keel. Check your connection and try again.'
/** [I've subscribed] got an answer from Keel that said nothing of the subscription: the card's own words for it. */
export const CANT_CHECK_LINE = 'Keel can’t check your subscription right now.'

/** The sheet a browser shows for anything that would need a subscription. */
export const SHEET_TITLE = 'Subscribe in the iPhone app'
export const sheetText = (first: Place['first']): string =>
  `To add payments you need a subscription, and Keel sells it only in its iPhone app.${signInThere(first)}`
export const NOT_NOW = 'Not now'
