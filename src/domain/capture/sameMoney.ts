import { ANNOUNCED_CHARGE_DAYS, dayGap, mayAnswerBoth, type PossibleMatch, type PushDates } from './duplicate'
import type { Direction } from './direction'
import { sameWording, type Wording } from './grouping'
import { isAnnounced, shiftDay } from './reviewDates'
import { memoryOf, type SameAnswer, type SameMemory } from './sameAnswers'

/**
 * "Same payment?": whether two things are one payment told twice. A bank words one payment several ways (a card hold and
 * its charge, a purchase and a balance notice), and a person also types payments in. The question is always about two
 * items, at least one of them waiting for a look, and only the person's answer ever makes them one.
 */

/** How many days apart two items may be. A bill the bank announced has `ANNOUNCED_CHARGE_DAYS` after the day it named. */
export const SAME_PAYMENT_DAYS = 5

/** The app asks about one item at most this often, so one odd notice of a common price cannot start a chain of questions. */
export const MAX_QUESTIONS = 2

/** One waiting payment, or one entry already in the app, as the person sees it. */
export interface Money {
  /** A recommendation's id, or `entryKey` of an entry. */
  key: string
  /** Without its sign. Null when no notice gave one. */
  amountCents: number | null
  currency: string | null
  direction: Direction | null
  /** The day of the notice that made it, also for an entry the person then dated another day. An entry's own day otherwise. */
  date: string
  /** The notice that made it, or null for an entry typed by hand. */
  push: PushDates | null
  /** Whether that notice wrote a minus on the amount: money really left. */
  minus: boolean
  /** How every notice behind it is worded, the ones that joined it too. */
  wordings: readonly Wording[]
  /** When a waiting payment reached the server. */
  createdAt: string
  /** The sender's name as the merchant index keys it, for a waiting payment that has one. Null for an entry. */
  name?: string | null
  /** The entry, with the payment that answers for it, when it is already in the app. */
  entry?: { row: PossibleMatch; answeredBy: string | null }
}

/** Why two items are not asked about. */
export type NotSame =
  | 'both-in-the-app'
  | 'no-amount'
  | 'other-amount'
  | 'other-currency'
  | 'no-direction'
  | 'other-direction'
  | 'worded-alike'
  | 'two-bills'
  | 'bill-after-charge'
  | 'too-far'
  | 'said-different'
  | 'asked-twice'

export const entryKey = (transactionId: number) => `entry:${transactionId}`

const inEuros = ({ currency }: Money) => currency === null || currency === 'EUR'
const announced = ({ push }: Money) => push !== null && isAnnounced(push.occurredAt, push.localDate)

/**
 * A bill announced by a sender and the charge the same sender then reported: a bank may take a little other than it
 * said, and without the question the two would be saved twice.
 */
const billAndItsCharge = (
  a: Money,
  b: Money,
) => !!a.name && a.name === b.name && a.push !== null && b.push !== null && mayAnswerBoth(a.push, b.push)

function amountsDiffer(
  a: Money,
  b: Money,
): NotSame | null {
  if (!a.amountCents || !b.amountCents) return 'no-amount'
  if (a.amountCents !== b.amountCents && !billAndItsCharge(a, b)) return 'other-amount'
  if (!inEuros(a) || !inEuros(b)) return 'other-currency'
  if (a.direction === null || b.direction === null) return 'no-direction'
  return a.direction === b.direction ? null : 'other-direction'
}

/** An announced bill against its charge, or against an entry typed from 5 days before the notice came. */
function billsApart(
  bill: Money & { push: PushDates },
  other: Money,
): NotSame | null {
  if (other.push === null) {
    const early = other.date < shiftDay(bill.push.occurredAt.slice(0, 10), -SAME_PAYMENT_DAYS)
    return early || dayGap(other.date, bill.date) > ANNOUNCED_CHARGE_DAYS ? 'too-far' : null
  }
  if (announced(other)) return 'two-bills'
  if (mayAnswerBoth(bill.push, other.push)) return null
  return Date.parse(bill.push.occurredAt) >= Date.parse(other.push.occurredAt) ? 'bill-after-charge' : 'too-far'
}

function datesApart(
  a: Money,
  b: Money,
): NotSame | null {
  const [first, other] = announced(a) ? [a, b] : [b, a]
  if (announced(first)) return billsApart({ ...first, push: first.push! }, other)
  return Math.abs(dayGap(a.date, b.date)) > SAME_PAYMENT_DAYS ? 'too-far' : null
}

/**
 * Why the app does not ask whether these two are one payment, or null when it may. The bank sends each wording once per
 * payment, so two notices worded alike are two payments, whichever of an item's notices they are.
 */
export function whyNotSame(
  a: Money,
  b: Money,
  memory: SameMemory,
): NotSame | null {
  if (a.entry && b.entry) return 'both-in-the-app'
  const differ = amountsDiffer(a, b)
  if (differ) return differ
  if (a.wordings.some((w) => b.wordings.some((v) => sameWording(w, v)))) return 'worded-alike'
  const apart = datesApart(a, b)
  if (apart) return apart
  if (memory.saidDifferent(a.key, b.key)) return 'said-different'
  return Math.max(memory.asked(a.key), memory.asked(b.key)) >= MAX_QUESTIONS ? 'asked-twice' : null
}

/** Which of two items the app keeps when they are the same payment, and why that one. */
export interface Staying {
  stays: Money
  why: 'entry' | 'charge' | 'minus' | 'later'
}

/**
 * An entry stays over a waiting payment. Of two waiting, the charge stays over the bill that announced it, then the one
 * written with a minus, then the later.
 */
export function whichStays(
  a: Money,
  b: Money,
): Staying {
  if (a.entry || b.entry) return { stays: a.entry ? a : b, why: 'entry' }
  if (announced(a) !== announced(b)) return { stays: announced(a) ? b : a, why: 'charge' }
  if (a.minus !== b.minus) return { stays: a.minus ? a : b, why: 'minus' }
  return { stays: isNewer(a, b) ? a : b, why: 'later' }
}

const arrived = ({ push, createdAt }: Money) => (push ? Date.parse(push.occurredAt) : Date.parse(createdAt))

const isNewer = (
  a: Money,
  b: Money,
) => arrived(a) > arrived(b) || (arrived(a) === arrived(b) && a.key > b.key)

interface Pair {
  /** Always a waiting payment: the newer of two. */
  payment: Money
  other: Money
  gap: number
}

const latestFirst = (
  a: Money,
  b: Money,
) => b.createdAt.localeCompare(a.createdAt)

/** The closest by date, then one with an entry, the newest payment, and the entry or payment that came last. */
const closestFirst = (
  p: Pair,
  q: Pair,
) =>
  p.gap - q.gap ||
  Number(!p.other.entry) - Number(!q.other.entry) ||
  latestFirst(p.payment, q.payment) ||
  (q.other.entry?.row.transactionId ?? 0) - (p.other.entry?.row.transactionId ?? 0) ||
  latestFirst(p.other, q.other) ||
  q.payment.key.localeCompare(p.payment.key) ||
  q.other.key.localeCompare(p.other.key)

/**
 * The pairs to ask about now. An item is in one question at a time, so a third one that fits is asked about after the
 * first answer. The order of `items` never matters.
 */
export function pairsToAsk(
  items: readonly Money[],
  answers: readonly SameAnswer[],
): Array<readonly [Money, Money]> {
  const memory = memoryOf(items, answers)
  const pairs: Pair[] = []
  items.forEach((a, i) => {
    for (const b of items.slice(i + 1)) {
      if (whyNotSame(a, b, memory)) continue
      const [payment, other] = b.entry || (!a.entry && latestFirst(a, b) < 0) ? [a, b] : [b, a]
      pairs.push({ payment, other, gap: Math.abs(dayGap(a.date, b.date)) })
    }
  })
  const taken = new Set<Money>()
  return pairs.sort(closestFirst).flatMap(({ payment, other }) => {
    if (taken.has(payment) || taken.has(other)) return []
    taken.add(payment).add(other)
    return [[payment, other] as const]
  })
}

/** The question as a waiting payment of the list carries it. */
export interface SameQuestion {
  /** The other item: a waiting payment by its id, or an entry with enough of it to show it. */
  other: { payment: string } | { entry: PossibleMatch }
  /** Which of the two is kept on "Yes, same". The one that is not kept is always a waiting payment. */
  stays: 'this' | 'other'
  why: Staying['why']
}

const otherOf = ({ key, entry }: Money): SameQuestion['other'] => (entry ? { entry: entry.row } : { payment: key })

/** The question of each waiting payment that has one, by the payment's id. Two waiting payments carry it both. */
export function sameQuestions(
  items: readonly Money[],
  answers: readonly SameAnswer[],
): Map<string, SameQuestion> {
  return new Map(
    pairsToAsk(items, answers).flatMap(([a, b]) => {
      const { stays, why } = whichStays(a, b)
      const ask = (
        one: Money,
        other: Money,
      ) => [one.key, { other: otherOf(other), stays: stays === one ? 'this' : 'other', why }] as const
      return b.entry ? [ask(a, b)] : [ask(a, b), ask(b, a)]
    }),
  )
}
