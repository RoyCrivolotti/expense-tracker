import { paymentDirection } from '#src/domain/capture/direction.ts'
import { NO_HINT, mayTap } from '#src/domain/capture/seriesTap.ts'
import type { ReviewReason } from '#src/domain/capture/review.ts'
import { EU_MONEY_FORMAT, type MoneyFormat } from '#src/engine/money.ts'
import type { ReviewView } from './reviewFields'
import { weekdayDay } from './reviewFormat'
import { wholeMoney } from './reviewRowText'

const BECAUSE: Record<
  ReviewReason,
  (
    view: ReviewView,
    format: MoneyFormat,
    today: string,
  ) => string
> = {
  announced: (
    v,
    _format,
    today,
  ) =>
    `the bank announced it for ${weekdayDay(v.date)}, ${
      v.date > today ? 'so the money has not moved yet' : 'and its charge may still come in a notice of its own'
    }`,
  'no-amount': () => "the bank's message had no amount",
  'zero-amount': () => 'the amount came through as zero',
  'amount-relearned': () => 'the amount was read from another place in the message than before',
  'no-merchant': () => "the bank's message names no merchant",
  'no-category': () => 'it has no category yet',
  'no-account': (v) => (v.askCard ? 'the number is not linked to an account yet' : 'it has no account yet'),
  foreign: () => 'it is not in euros',
  'own-money': (v) =>
    v.type === null
      ? 'it looks like your own money moving, so the type is yours to pick'
      : 'it looks like an investment, which is yours to confirm',
  // Said last (`whyReasons`), so what to do about it ends the paragraph. A series that filled the fields gave the type
  // too, and is named just before.
  refund: (v) =>
    `${
      v.filled ? 'that one was saved as a refund before' : 'a message like this one was saved as a refund before'
    }. If you paid this, choose Expense`,
  'other-price': (
    v,
    format,
  ) => `${v.description} is usually ${wholeMoney(v.usualCents ?? 0, format)}`,
  'month-edge': () => 'it is close to the edge of a budget month',
  'same-payment': () => 'it may be there already',
  // The bank may have sent this kind of message many times: what has not happened is an add from one.
  'new-shape': () => 'you have not added a payment from this kind of message yet',
  // The bank's name, since the shop may well be saved under a name of the person's own.
  'new-merchant': () => "you have not saved anything under the bank's name for this shop yet",
  // Also for a shop typed by hand for years: what is learned here is its notifications, two saves of which bring one tap.
  'still-learning': () => "Keel is still learning this shop's notifications",
  // `describeRecommendation` drops this reason where a series names the payment, so the description is the saved name.
  'saved-once': (v) =>
    `you have saved this merchant only once, as ${v.description}${
      onlySaveStops(v) ? '. Save it once more and the next one can be added with one tap' : ''
    }`,
  'new-spelling': (v) => `it may be ${v.description}, which you saved under another spelling of this merchant's name`,
  'mixed-description': () => 'you have named this merchant in more than one way',
}

/**
 * True when the one save is all that keeps one tap from adding the payment: nothing else is in doubt, so a second
 * save under the same name lets the next one through. Said only then, so the promise is never made where another doubt
 * would still stop the next one.
 */
function onlySaveStops(view: ReviewView): boolean {
  return (
    view.reasons.length === 1 &&
    !view.filled &&
    hintReasons(view).length === 0 &&
    mayTap(view.hint ?? NO_HINT, view.cardBill)
  )
}

/** Where a monthly payment's series usually goes from, or for money coming in, where it usually goes into. */
function usualAccount(
  view: ReviewView,
  description: string,
): string {
  const account = view.hintAccount ?? 'another account'
  return paymentDirection(view.type) === 'in'
    ? `${description} usually comes into ${account}`
    : `you pay ${description} from ${account}`
}

/** What a monthly payment's hint asks the person: which of two it is, whether it moved account, whether it was renamed. */
function hintReasons(view: ReviewView): string[] {
  const { hint } = view
  if (hint?.kind === 'choose') return ['it could be either of two monthly payments']
  if (hint?.kind === 'moved') return [`${usualAccount(view, hint.series.description)}, so it may have moved`]
  if (hint?.kind === 'renamed') return [`you added it as ${hint.votedDescription} before, so it may have been renamed`]
  return []
}

/**
 * Every reason a payment needs a look, in words that follow "because". The review view asks
 * "Same payment?" under it, so that is not said here a second time.
 */
export function whyReasons(
  view: ReviewView,
  today: string,
  format: MoneyFormat = EU_MONEY_FORMAT,
): string[] {
  return [
    ...(view.cardBill.kind === 'none' ? [] : ['it may be a card bill']),
    ...view.reasons.filter((r) => r !== 'same-payment' && r !== 'refund').map((r) => BECAUSE[r](view, format, today)),
    ...hintReasons(view),
    ...(view.filled ? ['it was matched to a monthly payment for the first time'] : []),
    ...(view.reasons.includes('refund') ? [BECAUSE.refund(view, format, today)] : []),
  ]
}

/** When the bank's message arrived, on the phone's clock: "Sun 22 Nov, 12:31". */
export function arrivedLabel(view: ReviewView): string {
  if (view.fromMessage) return `${weekdayDay(view.fromMessage.arrivedDate)}, ${view.fromMessage.arrivedTime}`
  return [weekdayDay(view.date), view.time].filter(Boolean).join(', ')
}
