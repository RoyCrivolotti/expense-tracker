import type { RecommendationInfo } from '../data/recommendationsApi'
import { cardBillFor, type CardBillAccount, type CardBillAnswer, type CardStatement } from '../domain/capture/cardBill'
import { merchantKeyOf } from '../domain/capture/merchants'
import { makeRecommendation, pushAt } from './reviewKit'

/** The person's accounts: a debit account, and two deferred cards whose names share no word. Invented. */
export const BILL_ACCOUNTS: CardBillAccount[] = [
  { id: 1, name: 'Main Debit', settlement: 'immediate', active: true },
  { id: 2, name: 'Travel Credit', settlement: 'deferred', active: true },
  { id: 4, name: 'Garden Rewards', settlement: 'deferred', active: true },
]

/** What is logged on a card for a month, unpaid unless `paidOn` is given. */
export const statement = (
  accountId: number,
  yearMonth: string,
  totalCents: number,
  paidOn: string | null = null,
): CardStatement => ({ accountId, yearMonth, totalCents, paid: paidOn !== null, paidOn })

export interface BillWorld {
  statements?: CardStatement[]
  /** Answers by merchant text, keyed as the server keys them. */
  answers?: [string, CardBillAnswer][]
  accounts?: CardBillAccount[]
  rolloverDay?: number
  /** The push wrote a minus on the amount. */
  minus?: boolean | null
  notCardBill?: boolean
}

/**
 * A waiting payment with the `cardBill` field the list would give it, worked out by the server's own rules
 * (`cardBillFor`) from the statements and answers given. Defaults to a payment of 1.000,00 € on 2 Nov 2026 with a
 * minus, against an unpaid October on Travel Credit of the same amount.
 */
export function billRec(
  over: Partial<RecommendationInfo> = {},
  world: BillWorld = {},
): RecommendationInfo {
  const rec = makeRecommendation({
    amountCents: 100000,
    localDate: '2026-11-02',
    occurredAt: pushAt(2026, 11, 2),
    merchantRaw: 'PAGO RECIBO EJEMPLO',
    ...over,
  })
  const answers = new Map(
    (world.answers ?? []).flatMap(([text, answer]) => {
      const key = merchantKeyOf(text)
      return key === null ? [] : [[key, answer] as const]
    }),
  )
  const cardBill = cardBillFor(
    {
      amountCents: rec.amountCents,
      currency: rec.currency,
      type: rec.suggestion ? rec.suggestion.type : rec.suggestedType,
      accountId: rec.accountId,
      localDate: rec.localDate,
      occurredAt: rec.occurredAt,
      merchantRaw: rec.merchantRaw,
      amountMinus: world.minus === undefined ? true : world.minus,
      notCardBill: world.notCardBill ?? false,
    },
    {
      accounts: world.accounts ?? BILL_ACCOUNTS,
      statements: world.statements ?? [statement(2, '2026-10', 100000)],
      answers,
      rolloverDay: world.rolloverDay ?? 1,
    },
  )
  return { ...rec, cardBill }
}
