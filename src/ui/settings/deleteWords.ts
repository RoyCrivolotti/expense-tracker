/**
 * Everything deleting an account says: the part of Settings, Account that starts it, the window and the screen after it.
 * A file of their own, so that a test can hold every line as it was chosen. "Google" and "Apple" swap with the first
 * sign-in, and every date carries its year.
 */
import type { Provider } from '../access/signInWords'
import { dayOf } from '../dayWords'

const NAMES: Record<Provider, string> = { apple: 'Apple', google: 'Google' }

// The part of Settings, Account.
export const DELETE_ACCOUNT = 'Delete account'
export const DELETES = 'Deletes your account and everything you saved in Keel. First you see what that means.'
export const DELETES_RENEWING =
  'Deletes your account and everything you saved in Keel. It doesn’t cancel your subscription: only you can, with Apple.'
export const CARRIED_OVER = 'This account came from Keel’s old address, so it can’t be deleted here.'

// The subscription, when Apple would charge or Keel can't tell.
export const SUBSCRIPTION_TITLE = 'First, your subscription'
export const renewsLine = (on: string | null): string =>
  on
    ? `Deleting your account doesn’t cancel your subscription. Only you can, with Apple. If you don’t, Apple charges you again on ${dayOf(on)}.`
    : 'Deleting your account doesn’t cancel your subscription. Only you can, with Apple.'
export const PAYMENT_FAILED =
  'Apple is still trying to take a payment for your subscription. Cancel it with Apple first, or you may still be charged.'
export const CANT_CHECK =
  'Keel can’t check your subscription right now. If you have one, cancel it with Apple first: deleting your account doesn’t cancel it.'
export const MANAGE = 'Manage subscription'
export const WITHOUT_CANCELLING = 'Continue without cancelling'
export const BACK_CANCELLED = 'Your subscription is cancelled, so Apple won’t charge you again.'
export const backStillRenews = (on: string | null): string =>
  on
    ? `As far as Keel knows, it still renews on ${dayOf(on)}. If you’ve just cancelled it, go on: Keel can hear of it late.`
    : 'As far as Keel knows, it still renews. If you’ve just cancelled it, go on: Keel can hear of it late.'
export const CONTINUE = 'Continue'
export const CANCEL = 'Cancel'

// The main sheet.
export const MAIN_TITLE = 'Delete your Keel account?'
export const POINTS = [
  'Everything you saved is deleted at once, receipt photos too. You can’t undo this.',
  'You’re signed out everywhere, and notifications stop. Each device deletes its saved copy the next time it’s online.',
  'Copies in Keel’s backups go within 30 days.',
] as const
/** The fourth point, for an account that had a free month: its note stays a year (`docs/SUBSCRIPTIONS.md`). */
export const freeMonthPoint = (provider: Provider): string =>
  `Keel remembers for one year that this ${NAMES[provider]} account had its free month.`
export const SHORTCUT_POINT =
  'Your Shortcut’s payments are no longer saved. Delete the Shortcut on your iPhone yourself.'
export const alreadyCancelled = (until: string): string =>
  `Your subscription is already cancelled, so Apple won’t charge you again. It runs until ${dayOf(until)}, but you need a Keel account to use it.`
export const EXPORT_TITLE = 'Export your transactions first'
export const EXPORT_DETAIL = 'A file without receipt photos or goals.'
export const EXPORT = 'Export'
export const confirmWith = (
  provider: Provider,
  email: string | null,
): string =>
  email
    ? `Confirm it’s you, with the ${NAMES[provider]} account that opens Keel: ${email}`
    : `Confirm it’s you, with the ${NAMES[provider]} account that opens Keel.`

// The last question.
export const LAST_TITLE = 'Delete your account now?'
const LAST_DELETES = 'This deletes your account and everything in it, and you can’t undo it.'
export const LAST_TEXT = `You’ve confirmed it’s you. ${LAST_DELETES}`
/** For Apple's reviewer, who confirmed nothing: there was nothing to confirm with. */
export const LAST_TEXT_UNCONFIRMED = LAST_DELETES
export const STILL_RUNNING = [
  'Your subscription is still running.',
  'Apple goes on charging until you cancel it.',
] as const
export const DELETING = 'Deleting your account…'
export const TRY_AGAIN = 'Try again'

/** What went wrong, said over the buttons. Nothing was deleted in any of them but the last three, which say so. */
export type DeleteProblem =
  | 'cancelled'
  | 'different-account'
  | 'too-long'
  | 'failed'
  | 'provider-down'
  | 'unreachable'
  | 'too-many'
  | 'keel-error'
  | 'carried-over'
  | 'checking'
  | 'unclear'
  | 'not-deleted'

export function problemLine(
  problem: DeleteProblem,
  provider: Provider,
): string {
  const name = NAMES[provider]
  const lines: Record<DeleteProblem, string> = {
    cancelled: 'You didn’t confirm, so nothing was deleted.',
    'different-account': `That’s a different ${name} account, so nothing was deleted. Choose the one that opens this Keel account.`,
    'too-long': 'That took too long, so nothing was deleted. Confirm it’s you again.',
    failed: 'Keel couldn’t confirm it’s you, so nothing was deleted. Try again.',
    'provider-down': `${name} sign-in isn’t working right now, so nothing was deleted. Try again in a few minutes.`,
    unreachable: 'Can’t reach Keel. Check your connection and try again.',
    'too-many': 'Too many attempts. Wait a minute and try again.',
    'keel-error': 'Something went wrong in Keel, and nothing was deleted. Try again in a few minutes.',
    'carried-over': CARRIED_OVER,
    checking: 'Keel didn’t answer. Checking whether your account was deleted…',
    unclear:
      'Can’t reach Keel, so it isn’t clear whether your account was deleted. Connect to the internet and try again.',
    'not-deleted': 'Your account wasn’t deleted. Try again.',
  }
  return lines[problem]
}

/**
 * Every line that can come over the buttons of the sheet before the trip while it is open, which keeps room for the
 * tallest. What the trip came back with is there when the sheet opens, and moves nothing.
 */
export const BEFORE_TRIP: readonly DeleteProblem[] = [
  'failed',
  'provider-down',
  'unreachable',
  'too-many',
  'keel-error',
]
/** The same for the last question. */
export const LAST_STEP: readonly DeleteProblem[] = [
  'unreachable',
  'keel-error',
  'carried-over',
  'checking',
  'unclear',
  'not-deleted',
]

// The screen after.
export const DELETED_TITLE = 'Your account is deleted'
export const DELETED_TEXT =
  'Everything you saved is gone from the app. Copies in Keel’s backups are deleted within 30 days.'
export const PHOTOS_LEFT = 'Some receipt photos are still being deleted. This takes up to a day.'
/** Said with the first sentence in bold. */
export const DELETED_RENEWING = STILL_RUNNING
export const DELETED_CANT_CHECK =
  'If you have a subscription, cancel it with Apple: deleting your account didn’t cancel it.'
export const DELETED_SHORTCUT =
  'You also set up a Shortcut that sends your bank’s notifications to Keel. Delete it in the Shortcuts app.'
export const APPLE_NOT_TOLD =
  'One step is left. On your iPhone, open Settings, your name, Sign in with Apple, Keel, and tap Delete.'
export const DONE = 'Done'
