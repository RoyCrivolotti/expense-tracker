/** Plans that vary one thing at a time, for a request that must end as the two an older page sends do. */
import type { Transaction } from '#src/domain/types.ts'
import { splitInstallmentCents } from '#src/domain/engine/installments.ts'
import type { Asked } from './planWorld'

/** What this payment and each later one come to, for a total and a number of payments. */
type Share = (
  cents: number,
  count: number,
) => Asked
const split: Share = (
  cents,
  count,
) => {
  const { perInstallmentCents, remainderCents } = splitInstallmentCents(Math.abs(cents), count)
  return { each: perInstallmentCents, now: Math.sign(cents) * (perInstallmentCents + remainderCents) }
}
const whole: Share = (cents) => ({ each: Math.abs(cents), now: cents })

const SHAPES: [string, Partial<Transaction>, Share][] = [
  ['an expense, split', { amountCents: 10_000 }, split],
  ['an expense of the whole amount each time', { amountCents: 2_500 }, whole],
  ['a refund, split', { type: 'refund', amountCents: 101 }, split],
  ['an income, split', { type: 'income', amountCents: 9_999 }, split],
  ['money put in an investment, split', { type: 'investment', amountCents: 7_777 }, split],
  ['money taken out of an investment', { type: 'investment', amountCents: -500 }, whole],
  ['a cancelled payment, which completes no plan', { cancelled: true }, split],
  ['a payment with a note', { notes: 'Blue' }, split],
]
/** Every shape over each number of instalments, from a past, this and a later month, on both accounts. */
export const PLAN_COMBINATIONS = SHAPES.flatMap(([shape, over, share]) =>
  (['card', 'debit'] as const).flatMap((account) =>
    ['2026-03', '2026-05', '2026-08'].flatMap((month) =>
      [1, 2, 3, 12, 120].map((count) => ({ shape, over, share, account, month, count })),
    ),
  ),
).filter(({ over, share, count }) => share(over.amountCents ?? 10_000, count).each! > 0)
