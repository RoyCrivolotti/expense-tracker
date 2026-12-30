import { paymentDirection } from '#src/domain/capture/direction.ts'
import { dayGap } from '#src/domain/capture/duplicate.ts'
import type { ReviewReason } from '#src/domain/capture/review.ts'
import { EU_MONEY_FORMAT, formatCents, type MoneyFormat } from '#src/engine/money.ts'
import { shortDayLabel } from '../format'
import type { ReviewView } from './reviewFields'
import { cardOf } from './reviewCardBill'
import { namesUsedNote } from './reviewNames'
import { monthWord, weekdayDay } from './reviewFormat'

/**
 * Where a row is drawn: the Dashboard card, the card's group of payments announced for a later day (drawn as the card,
 * under a heading that says they are announced), or the "See all" sheet, whose day headings already give the day.
 */
export type RowPlace = 'card' | 'announced' | 'sheet'

/** How a row's note is drawn: plain, something for the person to decide (amber), or a failure (red). */
export type NoteTone = 'plain' | 'need' | 'bad'

export interface RowNote {
  text: string
  tone: NoteTone
}

export interface RowTitle {
  /** What the row shows. */
  text: string
  /** What a button names the payment by: the same, or "Unnamed payment" where the row says only "Unnamed". */
  long: string
}

const UNNAMED = { in: 'Unnamed income', out: 'Unnamed payment' } as const

/** The person's own name for the payment, else the merchant, else "Unnamed". Never the bank's sentence. */
export function rowTitle(view: Pick<ReviewView, 'description' | 'unnamed' | 'type'>): RowTitle {
  if (!view.unnamed) return { text: view.description, long: view.description }
  const direction = paymentDirection(view.type)
  return { text: 'Unnamed', long: direction ? UNNAMED[direction] : 'Unnamed movement' }
}

/** A bill the bank announced ahead of the day it names. Null for a payment pushed as it happened or reported late. */
export function announcedOn(view: Pick<ReviewView, 'date' | 'fromMessage'>): string | null {
  return view.fromMessage && view.date > view.fromMessage.arrivedDate ? view.fromMessage.arrivedDate : null
}

/** True for an announced payment whose day has not come yet. */
export function notYetCharged(
  view: Pick<ReviewView, 'date' | 'fromMessage'>,
  today: string,
): boolean {
  return announcedOn(view) !== null && view.date > today
}

/** "Today", "Yesterday", else "Tue 24 Nov". */
export function relativeDay(
  iso: string,
  today: string,
): string {
  const ago = dayGap(today, iso)
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : weekdayDay(iso)
}

/**
 * What sits under the amount: the day on the card, the time in the sheet. A bill still to come says when it will be
 * charged ("Arrives" for money coming in) in both.
 */
export function rowWhen(
  view: Pick<ReviewView, 'date' | 'time' | 'fromMessage' | 'type'>,
  place: RowPlace,
  today: string,
): string {
  if (notYetCharged(view, today))
    return `${paymentDirection(view.type) === 'in' ? 'Arrives' : 'Charges'} ${shortDayLabel(view.date)}`
  if (place !== 'sheet') return relativeDay(view.date, today)
  return view.time ?? (announcedOn(view) ? 'Announced' : shortDayLabel(view.date))
}

/** "Oct or Nov budget?", the two months in calendar order. */
function edgeQuestion(view: Pick<ReviewView, 'budgetMonth' | 'edgeMonth'>): string {
  const months = [view.budgetMonth, view.edgeMonth ?? view.budgetMonth].sort()
  return `${months.map(monthWord).join(' or ')} budget?`
}

/** An amount as one word, so a line never breaks between the figure and its currency. */
export const wholeMoney = (
  cents: number,
  format: MoneyFormat,
): string => formatCents(cents, format).replace(/ /g, '\u00a0')

type Rule = (
  view: ReviewView,
  place: RowPlace,
  today: string,
  format: MoneyFormat,
) => RowNote | null

const has = (
  view: ReviewView,
  reason: ReviewReason,
) => view.reasons.includes(reason)

const need = (text: string): RowNote => ({ text, tone: 'need' })
const plain = (text: string): RowNote => ({ text, tone: 'plain' })

/**
 * What a possible card bill says. It comes before every other note: once it is a card's bill, its account, category
 * and type do not matter. The notes about the amount never meet it, since the rules look only at an amount in euros
 * above zero.
 */
function cardBillNote(view: ReviewView): RowNote | null {
  const outcome = view.cardBill
  if (outcome.kind === 'which') return need("Which card's bill?")
  if (outcome.kind === 'ask') return need('Card bill payment?')
  if (outcome.kind === 'ready') return plain(`${cardOf(view, outcome.accountId)?.name ?? 'Card'} bill`)
  return null
}

/**
 * Before the day comes and after: the money may not have moved, or its charge may yet come in a notice of its own. The
 * day it was announced for is beside it, under the amount; written here too, it is cut on a phone. A row in the card's
 * announced group, whose heading says it already, shows the note after it.
 */
const ANNOUNCED_NOTE: Rule = (v) => (has(v, 'announced') ? plain('Announced') : null)

/**
 * Every note a row can carry, most pressing first. A row shows the first that applies and nothing else: something the
 * person must decide comes before something they are only told, and what the payment is comes last.
 */
const NOTES: readonly Rule[] = [
  cardBillNote,
  ANNOUNCED_NOTE,
  (v) => (has(v, 'foreign') ? need('Not in euros') : null),
  (v) => (has(v, 'no-amount') ? need('Amount missing') : null),
  (v) => (has(v, 'zero-amount') ? need('Amount is zero') : null),
  (v) => (has(v, 'amount-relearned') ? need('Check the amount') : null),
  (v) => (has(v, 'own-money') ? need(v.type === null ? 'Pick a type' : 'Check the type') : null),
  (v) => (has(v, 'refund') ? need('Is it a refund?') : null),
  (v) =>
    v.hint?.kind === 'choose'
      ? need(paymentDirection(v.type) === 'in' ? 'Which monthly payment?' : 'Which monthly bill?')
      : null,
  (v) => (has(v, 'no-account') ? need('Which account?') : null),
  (v) => (v.hint?.kind === 'moved' ? need('Check the account') : null),
  (
    v,
    _place,
    _today,
    format,
  ) => (v.usualCents !== null ? need(`Usually ${wholeMoney(v.usualCents, format)}`) : null),
  (v) => (has(v, 'month-edge') ? need(edgeQuestion(v)) : null),
  (v) => (v.hint && v.hint.kind !== 'choose' ? plain(`Monthly, due ${shortDayLabel(v.hint.series.usualDate)}`) : null),
  // Only for a row that opens the form, where the names are: a row one tap adds says what the tap saves.
  (v) => {
    const used = v.oneTap ? null : namesUsedNote(v.rec.suggestion)
    return used ? plain(used) : null
  },
  (v) => (!v.unnamed && has(v, 'no-category') ? need('No category') : null),
  (
    v,
    place,
  ) => (v.unnamed ? plain(place !== 'sheet' && v.time ? `No merchant, ${v.time}` : 'No merchant named') : null),
  (v) => (has(v, 'mixed-description') ? plain('Name not settled') : null),
  (v) => (has(v, 'new-spelling') ? plain('New spelling') : null),
  (v) => (has(v, 'new-merchant') ? plain('New name') : null),
  (v) => (has(v, 'still-learning') ? plain('Still learning') : null),
  (v) => (has(v, 'saved-once') ? plain('Saved once') : null),
  (v) => (has(v, 'new-shape') ? plain('New wording') : null),
]

/** The one note under a row's title. A payment that came back after a failed send says so before anything else. */
export function rowNote(
  view: ReviewView,
  place: RowPlace,
  today: string,
  failed = false,
  format: MoneyFormat = EU_MONEY_FORMAT,
): RowNote {
  if (view.rec.sent) return { text: 'No answer. Add again', tone: 'bad' }
  if (failed) return { text: 'Not sent. Try again', tone: 'bad' }
  for (const rule of NOTES) {
    if (place === 'announced' && rule === ANNOUNCED_NOTE) continue
    const note = rule(view, place, today, format)
    if (note) return note
  }
  return plain(view.categoryName ?? '')
}

/**
 * The row's one button: Add only where one tap may add the payment, Mark paid only where one tap may mark a card's
 * statement paid, and Review for everything else.
 */
export function rowButton(view: Pick<ReviewView, 'oneTap' | 'cardBill'>): 'add' | 'mark-paid' | 'review' {
  if (view.cardBill.kind === 'ready') return 'mark-paid'
  return view.oneTap ? 'add' : 'review'
}
