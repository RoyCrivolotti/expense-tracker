/**
 * Whether a waiting payment may be a deferred card's monthly bill, charged to a current account. Added as an expense it
 * would count the card's purchases twice, so the rules here name the card and the statement it would pay, and the
 * review marks that statement paid instead (docs/CAPTURE-REVIEW.md, "A card's bill").
 *
 * Three routes lead to a card: a word its name shares with the merchant, an amount near what is logged on its statement,
 * and the person saying so. The first two are worked out here on every list read and never stored; only the person's
 * answers are (`capture_card_bills`, `recommendations.not_card_bill`).
 */
import { defaultBudgetMonth, shiftBudgetMonth, utcDateMs } from '../engine/dates'
import { merchantKeyOf } from './merchants'
import { isAnnounced } from './reviewDates'
import { accountNameWords, countingWords } from './cardBillWords'
import { cleanText } from './text'
import type { SuggestedType } from './types'

/**
 * How far a charge may be from a statement's total and still look like its bill: a fifth of the total, 20%. Kept as the
 * divisor so the comparison stays in whole cents.
 */
export const CARD_BILL_TOLERANCE_DIVISOR = 5

/** The most other payments one decision may take with it: a bill said twice, and a notice or two beside it. */
export const MAX_CARD_BILL_WITH = 10

/** How many days either side of a payment a statement marked paid on that day counts as already paid by it. */
export const PAID_RECENTLY_DAYS = 10

/** Whether a charge is within 20% of a positive total, either way: `|charge - total| <= total / 5`, with no rounding. */
export function nearTotal(
  chargeCents: number,
  totalCents: number,
): boolean {
  return totalCents > 0 && Math.abs(chargeCents - totalCents) * CARD_BILL_TOLERANCE_DIVISOR <= totalCents
}

/** One deferred card's statement for one budget month: what is logged on it, and whether it is marked paid. */
export interface CardStatement {
  accountId: number
  yearMonth: string
  /** Expenses less refunds in the month, cancelled rows left out: the figure the dashboard shows. */
  totalCents: number
  paid: boolean
  paidOn: string | null
}

/** A statement the payment would pay: the month and what is logged on it. */
export interface StatementToPay {
  yearMonth: string
  totalCents: number
}

/** A statement already marked paid close to the payment's day. */
export interface PaidStatement extends StatementToPay {
  paidOn: string
}

const dayNumber = (iso: string) => utcDateMs(iso) / 86_400_000

/**
 * The statement of one card a payment on `localDate` would pay: the oldest budget month with something logged on it
 * (a total above zero) that is not marked paid, no later than the month after the payment's own budget month. Oldest,
 * because with a rollover day the payment's own budget month is often the month after the statement it pays; and not
 * the nearest by amount, which would let a wrong amount choose the month. Null when the card has nothing to pay.
 */
export function statementToPay(
  statements: readonly CardStatement[],
  localDate: string,
  rolloverDay: number,
): StatementToPay | null {
  const last = shiftBudgetMonth(defaultBudgetMonth(localDate, rolloverDay), 1)
  let oldest: CardStatement | null = null
  for (const s of statements) {
    if (s.paid || s.totalCents <= 0 || s.yearMonth > last) continue
    if (oldest === null || s.yearMonth < oldest.yearMonth) oldest = s
  }
  return oldest && { yearMonth: oldest.yearMonth, totalCents: oldest.totalCents }
}

/**
 * The statement of one card marked paid within `PAID_RECENTLY_DAYS` of the payment, either side: the person marked it
 * from the dashboard before the bank's push came. The closest by day, the later one on a tie. Null when none is.
 */
export function paidRecently(
  statements: readonly CardStatement[],
  localDate: string,
): PaidStatement | null {
  const day = dayNumber(localDate)
  let best: PaidStatement | null = null
  for (const s of statements) {
    if (!s.paid || s.paidOn === null) continue
    const gap = Math.abs(dayNumber(s.paidOn) - day)
    if (!(gap <= PAID_RECENTLY_DAYS)) continue
    const bestGap = best === null ? Infinity : Math.abs(dayNumber(best.paidOn) - day)
    if (gap < bestGap || (gap === bestGap && best !== null && s.paidOn > best.paidOn)) {
      best = { yearMonth: s.yearMonth, totalCents: s.totalCents, paidOn: s.paidOn }
    }
  }
  return best
}

/** An account as the rules need it. */
export interface CardBillAccount {
  id: number
  name: string
  settlement: 'immediate' | 'deferred'
  active: boolean
}

/** A person's answer for one merchant key. A yes names the card. */
export type CardBillAnswer = { answer: 'yes'; accountId: number } | { answer: 'no' }

/** What the rules know about the person, the same for every payment of a list read. */
export interface CardBillContext {
  accounts: readonly CardBillAccount[]
  /** Every deferred card's statements: each month with something logged, and each one marked paid. */
  statements: readonly CardStatement[]
  /** The person's answers by merchant key. */
  answers: ReadonlyMap<string, CardBillAnswer>
  rolloverDay: number
}

/**
 * The type the list shows a payment with: its suggestion's when it has one, which reads the pushes joined to it when
 * its own push states no direction (`suggestFor`), else the type it arrived with. The list's rules and the card-bill
 * route both read it here, so a payment the list shows as money in is never taken as money out.
 */
export function shownType(p: {
  suggestedType: SuggestedType | null
  suggestion?: { type: SuggestedType | null } | null
}): SuggestedType | null {
  return p.suggestion ? p.suggestion.type : p.suggestedType
}

/** A waiting payment as the person will see it: the suggested amount, type and account where there is a suggestion. */
export interface CardBillPayment {
  amountCents: number | null
  currency: string | null
  type: SuggestedType | null
  accountId: number | null
  localDate: string
  occurredAt: string
  merchantRaw: string | null
  /** Whether the push that made it wrote a minus on the amount. Null for a push stored before the sign was kept. */
  amountMinus: boolean | null
  /** The person said this payment is not a card bill. */
  notCardBill: boolean
}

/** One active deferred card, the statement the payment would pay on it, and what points at it. */
export interface CardBillCard {
  accountId: number
  name: string
  toPay: StatementToPay | null
  paid: PaidStatement | null
  /** The merchant shares a counting word with the card's name. Only for a named merchant. */
  byName: boolean
  /**
   * The statement whose total the amount is within 20% of: the one to pay first, else the one paid
   * recently. Null when neither. The guards are applied by `cardBillOutcome`, not here.
   */
  amountNear: 'to-pay' | 'paid' | null
}

/**
 * What the list says about a payment and the person's deferred cards. `looked` is whether the rules look at it at all;
 * `cards` is every active deferred card whatever the rules say, since the person may call any payment a card bill.
 * These are raw signals with no guard applied: `cardBillOutcome` is the only reader of `amountNear` and `remembered`, and
 * a screen that read them directly would skip the money-left and monthly-series guards.
 */
export interface CardBill {
  looked: boolean
  /** The card the person said this sender's bills are for, while it is an active deferred card. */
  remembered: number | null
  /** The push says money left: a minus on its amount, or a bill the bank announced for a later day. */
  moneyLeft: boolean
  cards: CardBillCard[]
}

/** An expense, or a payment with no type yet, in euros (or no currency, as for a row stored before it was kept), above zero. */
function isEuroMoneyOut(p: CardBillPayment): boolean {
  return (
    (p.type === null || p.type === 'expense') &&
    (p.currency === null || p.currency === 'EUR') &&
    p.amountCents !== null &&
    p.amountCents > 0
  )
}

/**
 * Whether the rules look at a payment: money out (an expense, or no type yet), in euros, with an amount, not paid with
 * a deferred card (a purchase on a card is a purchase), and not answered "not a card bill" for it or its sender.
 */
function looksAt(
  p: CardBillPayment,
  ctx: CardBillContext,
  key: string | null,
): boolean {
  if (p.notCardBill || (key !== null && ctx.answers.get(key)?.answer === 'no')) return false
  if (!isEuroMoneyOut(p)) return false
  const account = p.accountId === null ? undefined : ctx.accounts.find((a) => a.id === p.accountId)
  return account?.settlement !== 'deferred'
}

/**
 * The `cardBill` field of one payment, or null when the person has no active deferred card. Every card is listed for
 * the manual route; what points at each is worked out only when the rules look at the payment.
 */
export function cardBillFor(
  p: CardBillPayment,
  ctx: CardBillContext,
): CardBill | null {
  const cards = ctx.accounts.filter((a) => a.settlement === 'deferred' && a.active)
  if (cards.length === 0) return null
  const key = merchantKeyOf(p.merchantRaw)
  const looked = looksAt(p, ctx, key)
  const accountWords = accountNameWords(ctx.accounts.filter((a) => a.settlement === 'immediate').map((a) => a.name))
  const merchantWords = looked && key !== null ? countingWords(cleanText(p.merchantRaw!), accountWords) : new Set()
  const answer = key === null ? undefined : ctx.answers.get(key)
  const remembered =
    looked && answer?.answer === 'yes' && cards.some((c) => c.id === answer.accountId) ? answer.accountId : null
  return {
    looked,
    remembered,
    moneyLeft: p.amountMinus === true || isAnnounced(p.occurredAt, p.localDate),
    cards: cards.map((card) => {
      const own = ctx.statements.filter((s) => s.accountId === card.id)
      const toPay = statementToPay(own, p.localDate, ctx.rolloverDay)
      const paid = paidRecently(own, p.localDate)
      const amount = p.amountCents ?? 0
      const shared = [...countingWords(card.name, accountWords)].some((w) => merchantWords.has(w))
      return {
        accountId: card.id,
        name: card.name,
        toPay,
        paid,
        byName: shared,
        amountNear: !looked
          ? null
          : toPay && nearTotal(amount, toPay.totalCents)
            ? 'to-pay'
            : paid && nearTotal(amount, paid.totalCents)
              ? 'paid'
              : null,
      }
    }),
  }
}

/**
 * What the review does about a possible card bill:
 * - `ready`: one tap may mark the statement paid. Only for a remembered sender whose amount is near the statement to
 *   pay, with no budget-month edge, so a first match always goes through the review view.
 * - `ask`: the review view asks about one card, chosen for the person when remembered.
 * - `which`: two or more cards qualify; the review view asks which, none picked.
 * - `none`: nothing points at a card. The person can still say it is one.
 */
export type CardBillOutcome =
  | { kind: 'none' }
  | { kind: 'ready'; accountId: number }
  | { kind: 'ask'; accountId: number }
  | { kind: 'which'; accountIds: number[] }

/** What the device knows that the list does not. */
export interface CardBillDeviceFacts {
  /** The payment fits a monthly series (`seriesMatch`): it is that bill, so its amount does not point at a card. */
  fitsSeries: boolean
  /** The payment's day may fall in another month for the statement's cash row, so the date needs a look. */
  edge: boolean
}

/**
 * The outcome for a payment's `cardBill`. A remembered sender points at its card alone. Otherwise a card qualifies by
 * name, or by amount when the push says money left and the payment fits no monthly series (the two guards: without
 * them an income or a transfer of a similar size, or a fixed monthly payment, would be asked about).
 */
export function cardBillOutcome(
  bill: CardBill | null,
  device: CardBillDeviceFacts,
): CardBillOutcome {
  if (bill === null || !bill.looked) return { kind: 'none' }
  if (bill.remembered !== null) {
    const card = bill.cards.find((c) => c.accountId === bill.remembered)!
    return card.amountNear === 'to-pay' && !device.edge
      ? { kind: 'ready', accountId: card.accountId }
      : { kind: 'ask', accountId: card.accountId }
  }
  const byAmount = bill.moneyLeft && !device.fitsSeries
  const qualifying = bill.cards.filter((c) => c.byName || (byAmount && c.amountNear !== null))
  if (qualifying.length === 0) return { kind: 'none' }
  if (qualifying.length === 1) return { kind: 'ask', accountId: qualifying[0]!.accountId }
  return { kind: 'which', accountIds: qualifying.map((c) => c.accountId) }
}
