import type { SuggestedType } from './types'
import { isAnnounced } from './reviewDates'

/** What comparing payments needs of a waiting one. */
export interface PaymentToMatch {
  localDate: string
  /** Positive cents, or null when the push gave none. */
  amountCents: number | null
  currency: string | null
  suggestedType: SuggestedType | null
}

/** A push's two dates as a recommendation keeps them: its arrival on the phone's clock and the day it is dated by. */
export interface PushDates {
  occurredAt: string
  localDate: string
}

/** An entry already in the app that a payment may be, with enough of it to show the row in full. */
export interface PossibleMatch {
  transactionId: number
  description: string
  date: string
  /** As stored, below zero for an investment taken back out, with the row's type and account: absent from a reader that predates them. */
  amountCents?: number
  type?: string
  accountId?: number
}

export { type Direction, paymentDirection, rowDirection } from './direction'

/** Whether the app can compare a payment at all: a known direction, an amount above zero, and euros. */
export function canMatch(
  p: PaymentToMatch,
): p is PaymentToMatch & { amountCents: number; suggestedType: SuggestedType } {
  return (
    p.suggestedType !== null &&
    p.amountCents !== null &&
    p.amountCents > 0 &&
    (p.currency === null || p.currency === 'EUR')
  )
}

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000

/** An entry's date minus a payment's, in days. Negative when the row is earlier. */
export function dayGap(
  rowDate: string,
  paymentDate: string,
): number {
  return Math.round(dayNumber(rowDate) - dayNumber(paymentDate))
}

/** How many days after the day an announcement names a bank may still report the charge: a week. */
export const ANNOUNCED_CHARGE_DAYS = 7

/** How many days before the named day a bank may report the charge: one, as when it books the evening before. */
export const ANNOUNCED_EARLY_DAYS = 1

/**
 * Whether two pushes may be a bill the bank announced and the charge it then reported: the announcement arrived first and
 * the charge is dated from `ANNOUNCED_EARLY_DAYS` before the day it named to `ANNOUNCED_CHARGE_DAYS` after. An
 * announcement after a charge, or a payment further from the named day, is another payment. Two announcements of one price stay apart: they may be two bills.
 */
export function mayAnswerBoth(
  one: PushDates,
  other: PushDates,
): boolean {
  const announced = isAnnounced(one.occurredAt, one.localDate)
  if (announced === isAnnounced(other.occurredAt, other.localDate)) return false
  const [announcement, report] = announced ? [one, other] : [other, one]
  if (Date.parse(announcement.occurredAt) >= Date.parse(report.occurredAt)) return false
  const late = dayGap(report.localDate, announcement.localDate)
  return late >= -ANNOUNCED_EARLY_DAYS && late <= ANNOUNCED_CHARGE_DAYS
}

/** A payment of a page, with what orders it among payments of the same day. */
export interface PagePayment extends PaymentToMatch {
  id: string
  /** When the push reached the server: of two payments equally close to a charge, the newer is given it first. */
  createdAt: string
}
