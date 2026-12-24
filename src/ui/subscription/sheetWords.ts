/** What the browser's sheet says, and what [I've subscribed] found: where nothing is sold, where to buy. */
import { NAMES, signInThere, type Place } from './subscriptionWords'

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
  `To add or change anything you need a subscription, and Keel sells it only in its iPhone app.${signInThere(first)}`
export const NOT_NOW = 'Not now'
/** The sheet for something tried while Keel can't check the subscription there is: the card's own words. */
export const CANT_CHECK_SHEET = {
  title: 'Keel can’t check your subscription right now',
  text: 'Until it can, you can look but not add or change anything. Nothing is lost.',
} as const
