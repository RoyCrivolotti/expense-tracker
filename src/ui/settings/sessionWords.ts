/** What Settings, Account says at a host of the app's own sign-in. A file of their own, so a test can hold every line. */
const NAMES: Record<string, string> = { apple: 'Apple', google: 'Google' }

/** Null for a provider a person is not told the name of, such as the test sign-in. */
export const signedInWith = (provider: string): string | null =>
  NAMES[provider] ? `Signed in with ${NAMES[provider]}` : null
export const SIGNED_IN_AS = 'Signed in as'
export const SIGNED_IN = 'Signed in'
export const APPLE_HIDES = 'Apple didn’t share an email address.'

export const SIGN_OUT = 'Sign out'
export const SIGNING_OUT = 'Signing out…'
export const STILL_SIGNED_IN = 'You’re still signed in: Keel couldn’t be reached. Try again.'
/** Said in a box, the first sentence over the second, as on the sign-in screen, once for every part of the Account view. */
export const OFFLINE_SIGN_OUT = [
  'You’re offline.',
  'Connect to the internet to sign out or delete your account.',
] as const
/** The same, on a saved copy once the sign-in has ended. */
export const ENDED_ACCOUNT = ['Your sign-in has ended.', 'Sign in again to delete your account.'] as const

/** Under both rows, on a computer only. */
export const LAST_DAYS =
  'On a computer, Keel signs you out after 7 days without opening it and removes the copy saved here. Opening Keel starts the 7 days again.'

export const SIGN_OUT_EVERYWHERE = 'Sign out everywhere'
export const signedInOn = (sessions: number): string =>
  sessions > 1
    ? `You’re signed in on ${sessions} devices or browsers, this one included.`
    : 'You’re signed in only here.'

export const EVERYWHERE_TITLE = 'Sign out everywhere?'
export const EVERYWHERE_POINTS = [
  'You’re signed out on every device and browser, this one included, and notifications stop on all of them.',
  'Each one deletes its saved copy the next time it connects to the internet.',
  'Nothing in your account is deleted, and you sign in the same way as before.',
] as const
/** Left out for someone known to have no Shortcut that sends payments: its key works with no one signed in. */
export const EVERYWHERE_CAPTURE =
  'Payments captured by your Shortcut keep coming in. To stop them, delete the key in Settings, Capture.'
export const CANCEL = 'Cancel'
export const STILL_SIGNED_IN_EVERYWHERE = 'You’re still signed in everywhere: Keel couldn’t be reached. Try again.'
