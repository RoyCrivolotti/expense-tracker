/**
 * Every line the sign-in screen can show, in one place, loaded with the screen. The two lines shown without it, while a
 * sign-in is finished and after a page is loaded again for another account, are in `signInArrival.ts` and
 * `changedHands.ts`. The two button labels are Apple's and Google's own wording and
 * may not change; anything else the screen says sits outside the buttons, since neither company allows text on them.
 */
import type { EndedWhy } from '#src/data/endedWhy.ts'

export type Provider = 'apple' | 'google'

/** Apple first, as the two companies' rules allow either way. */
export const PROVIDERS: readonly Provider[] = ['apple', 'google']

const NAMES: Record<Provider, string> = { apple: 'Apple', google: 'Google' }

export const SIGN_IN_HEADING = 'Sign in to Keel'
export const continueWith = (provider: Provider): string => `Continue with ${NAMES[provider]}`
export const FIRST_TIME = 'Used Keel before? Choose the same button as last time. Each one opens its own account.'
export const lastTime = (provider: Provider): string => `Last time you used ${NAMES[provider]}.`
export const opening = (provider: Provider): string => `Opening ${NAMES[provider]}…`
/** Said in a box, the first sentence over the second. */
export const OFFLINE_SENTENCES = ['You’re offline.', 'Connect to the internet to sign in.'] as const
export const OFFLINE = OFFLINE_SENTENCES.join(' ')
export const NO_WAYS = 'Sign-in isn’t available right now. Try again in a few minutes.'
export const TRY_AGAIN = 'Try again'

/** The sheet that signs in again over a saved copy. Its title is the words of the button that opens it. */
export const AGAIN_WHY = 'You’re looking at data saved on this device. Sign in to update it and make changes.'
export const AGAIN_LOSES_FORM = 'Signing in reloads Keel, and what you typed in the open form will be lost.'
export const NOT_NOW = 'Not now'

/** Why the person is on the screen, when a session of theirs has ended. `ran-out` is one that ended by itself. */
export type SignInReason = EndedWhy | 'ran-out'

const REASONS: Record<SignInReason, string> = {
  'signed-out': 'You’re signed out.',
  everywhere: 'You were signed out on all your devices. Everything you saved is still in your account.',
  removed: 'This Keel account was deleted.',
  connected: 'This sign-in now opens your other Keel account. Sign in again to go there.',
  'ran-out': 'Your sign-in has ended. Sign in to continue.',
  unsaid: 'You’ve been signed out. Sign in to continue.',
}

export const reasonLine = (reason: SignInReason): string => REASONS[reason]

/** What went wrong with a sign-in the person started. `provider-down` names the provider. */
export type SignInProblem =
  | { line: 'provider-down'; provider: Provider }
  | {
      line:
        | 'cancelled'
        | 'too-long'
        | 'failed'
        | 'unreachable'
        | 'keel-error'
        | 'unfinished'
        | 'too-many'
        | 'different-account'
        | 'needs-help'
    }

const PROBLEMS: Record<Exclude<SignInProblem['line'], 'provider-down'>, string> = {
  cancelled: 'Sign-in was cancelled.',
  'too-long': 'That took too long. Try again.',
  failed: 'Sign-in didn’t work. Try again.',
  unreachable: 'Can’t reach Keel. Check your connection and try again.',
  'keel-error': 'Something went wrong in Keel. Try again in a few minutes.',
  unfinished: 'Sign-in didn’t finish. Check your connection and try again.',
  'too-many': 'Too many attempts. Wait a minute and try again.',
  'different-account':
    'This email address already has a Keel account, and it opens with a different Google account. Press Continue with Google and choose that one.',
  'needs-help': 'Google can’t confirm that this email address is yours, so Keel didn’t open its account.',
}

/** What the server says of an account, which only a page that has just come back from the provider can have to say. */
const ONLY_ON_RETURN = ['different-account', 'needs-help'] satisfies SignInProblem['line'][]

/**
 * Every line that can come while the screen is open, which it keeps room for so that no line moves the buttons. The two
 * longest are not among them: they are there when the screen opens, or never.
 */
export function linesThatCanCome(reasons = true): string[] {
  const problems = Object.entries(PROBLEMS).filter(([line]) => !(ONLY_ON_RETURN as string[]).includes(line))
  return [
    OFFLINE,
    NO_WAYS,
    ...(reasons ? Object.values(REASONS) : []),
    ...problems.map(([, words]) => words),
    ...PROVIDERS.map((provider) => problemLine({ line: 'provider-down', provider })),
  ]
}

export function problemLine(problem: SignInProblem): string {
  if (problem.line === 'provider-down') {
    return `${NAMES[problem.provider]} sign-in isn’t working right now. Try again in a few minutes.`
  }
  return PROBLEMS[problem.line]
}
