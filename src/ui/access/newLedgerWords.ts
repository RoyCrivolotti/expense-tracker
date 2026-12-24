/** What the screen that starts a new ledger says, beside what it shares with Settings, Account (`sessionWords.ts`). */
import type { FreeMonth } from '#src/data/accessApi.ts'
import { dayOf } from '../dayWords'

export const NEW_LEDGER = 'A new ledger'

/** In the account box, for somebody who pressed the other button than last time. */
export const OTHER_ACCOUNT = 'Already use Keel? This is a different account.'
/** What they can do about it. Keel cannot know that this is their case, so it is said to everyone. */
export const WAY_BACK = 'Sign out, then sign in the way you did before.'

export const START = 'Start my ledger'
export const STARTING = 'Starting…'

/** "By starting, you accept the Terms of use and the Privacy policy.", with the two names as links. */
export const TERMS_SENTENCE = ['By starting, you accept the ', ' and the ', '.'] as const
export const TERMS = 'Terms of use'
export const PRIVACY = 'Privacy policy'

export const CANT_START = 'Can’t reach Keel. Check your connection and try again.'
export const START_FAILED = 'Something went wrong in Keel. Try again in a few minutes.'
/** Said in a box, the first sentence over the second. */
export const OFFLINE_START = ['You’re offline.', 'Connect to the internet to start your ledger or sign out.'] as const

/**
 * The line over Start, by what Start will give (the server's word, `freeMonth`): a new month, the rest of one this
 * sign-in had before its account was deleted, or none. Nothing is promised when the server could not say.
 */
export function monthLine(month: FreeMonth | undefined): string | null {
  switch (month?.state) {
    case 'none':
      return 'Your ledger starts empty. The first month is free, and you don’t need a subscription for it.'
    case 'running':
      return `You deleted your account, but your free month runs until ${dayOf(month.ends)}. You can use Keel again until then.`
    case 'over':
      return `Your free month ended on ${dayOf(month.ends)}. To add anything from now on, you need a subscription.`
    default:
      return null
  }
}
