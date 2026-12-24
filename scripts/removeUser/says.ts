/** What `npm run auth:remove-user` says when it refuses, and what the operator has to tell somebody it removed. */
import type { RemovalRefused } from '#functions/_shared/auth/removalRefused.ts'
import type { StillRenewing } from '#functions/_shared/entitlement/subscriptionRepository.ts'
import type { Request } from './args'

/** For the operator to send, since Keel sends no mail. */
export const TELL_THEM =
  'Your Keel account has been removed. Apple will keep charging your subscription until you cancel it: on your iPhone ' +
  'open Settings, your name, Subscriptions. Keel cannot cancel it or refund it for you; Apple handles refunds at ' +
  'reportaproblem.apple.com.'

const renewals = (renewing: readonly StillRenewing[]) =>
  renewing.map(({ productId, renewsAt }) => `  ${productId}, next charge ${renewsAt ?? 'on a date Keel does not hold'}`)

/** Why nobody was removed, in the operator's words. */
export function refusal(
  error: RemovalRefused,
  { database, userId }: Request,
): string[] {
  switch (error.why) {
    case 'renewing':
      return [
        `Refused: Apple still charges person ${userId}, for an app they could no longer open.`,
        ...renewals(error.renewing),
        'Only they can cancel it. Add --even-if-renewing to remove them all the same.',
      ]
    case 'no-note-key':
      return [
        `Refused: person ${userId} had a free month, which Keel notes for a year so it is not given twice.`,
        `Run it again with FREE_MONTH_NOTE_KEY set in this shell to ${database}'s value.`,
      ]
    case 'wrong-note-key':
      return [
        `Refused: the FREE_MONTH_NOTE_KEY in this shell is not the key ${database} keeps its free-month notes under,`,
        `or ${database} has none recorded yet. Nothing was removed. Set it to that environment's value and run it again.`,
      ]
    case 'no-photo-store':
      return [`Refused: they have photos. Name the bucket ${database} keeps them in with --receipts <bucket>.`]
    case 'operator':
      return [`Refused: person ${userId} is the operator, whom nothing removes.`]
    case 'operator-unknown':
      return [
        'Refused: their ledger is from the old address, and nothing here says whether it is the operator’s own.',
        `Put the operator’s address in config/access.json: the one their own ledger in ${database} is under.`,
      ]
    default:
      return [`Refused: ${error.message}.`]
  }
}
