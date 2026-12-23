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

/** Apple's reviewer's way in, under the buttons, only while Keel takes a code (`ReviewCode.tsx`). */
export const REVIEW_LINK = 'Reviewing Keel? Enter a code'
export const REVIEW_CODE_LABEL = 'Review code'
export const REVIEW_SIGN_IN = 'Sign in'
export type CodeProblem = SignInProblem | { line: 'wrong-code' } | { line: 'closed' }
const CODE_PROBLEMS = {
  'wrong-code': 'That code didn’t work. Check it and try again.',
  closed: 'Signing in with a code isn’t open right now.',
}
export const codeProblemLine = (problem: CodeProblem): string =>
  problem.line === 'wrong-code' || problem.line === 'closed' ? CODE_PROBLEMS[problem.line] : problemLine(problem)

/** The sheet that signs in again over a saved copy. Its title is the words of the button that opens it. */
export const AGAIN_WHY = 'You’re looking at data saved on this device. Sign in to update it and make changes.'
export const AGAIN_LOSES_FORM = 'Signing in reloads Keel, and what you typed in the open form will be lost.'
export const NOT_NOW = 'Not now'

/** A saved copy that went unused for 7 days on a computer: not shown while the server has not been asked, then removed. */
export type UnusedCopy = 'hidden' | 'removed'

/**
 * Why the person is on the screen, when a session of theirs has ended. `ran-out` is one that ended by itself, and `unused`
 * one that did after the 7 days of a computer. `copy-hidden` is all that a computer with no network can say after them.
 */
export type SignInReason = EndedWhy | 'ran-out' | 'unused' | 'copy-hidden'

/** Said in a box as the offline line is, which it takes the place of. */
export const HIDDEN_SENTENCES = [
  'Keel wasn’t opened on this computer for 7 days, so the copy saved here is hidden.',
  'Connect to the internet to continue.',
] as const

const REASONS: Record<SignInReason, string> = {
  'signed-out': 'You’re signed out.',
  everywhere: 'You were signed out on all your devices. Everything you saved is still in your account.',
  removed: 'This Keel account was deleted.',
  connected: 'This sign-in now opens your other Keel account. Sign in again to go there.',
  'ran-out': 'Your sign-in has ended. Sign in to continue.',
  unsaid: 'You’ve been signed out. Sign in to continue.',
  unused:
    'Keel wasn’t opened on this computer for 7 days, so you were signed out. Everything you saved is still in your account.',
  'copy-hidden': HIDDEN_SENTENCES.join(' '),
}

export const reasonLine = (reason: SignInReason): string => REASONS[reason]

/** The two after 7 days on a computer, which no other reason turns into, and which turn into each other. */
const isAfterUnusedDays = (reason: SignInReason): boolean => reason === 'unused' || reason === 'copy-hidden'

/** Which reasons the line keeps room for: none where what is around it says why, and those two only where one is there. */
export type ReasonRoom = 'none' | 'usual' | 'unused'

export function roomFor(reason: SignInReason | null | undefined): ReasonRoom {
  if (reason === undefined) return 'none'
  return reason !== null && isAfterUnusedDays(reason) ? 'unused' : 'usual'
}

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
export function linesThatCanCome(reasons: ReasonRoom = 'usual'): string[] {
  const problems = Object.entries(PROBLEMS).filter(([line]) => !(ONLY_ON_RETURN as string[]).includes(line))
  return [
    OFFLINE,
    NO_WAYS,
    ...(Object.keys(REASONS) as SignInReason[])
      .filter((reason) => reasons === 'unused' || (reasons === 'usual' && !isAfterUnusedDays(reason)))
      .map(reasonLine),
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
