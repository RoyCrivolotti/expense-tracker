/** What the screen that starts a new ledger says, beside what it shares with Settings, Account (`sessionWords.ts`). */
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
