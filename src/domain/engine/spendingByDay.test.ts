import { describe, expect, it } from 'vitest'
import { makeTransaction } from '#src/testing/factories.ts'
import type { Transaction } from '../types'
import { budgetMonthLength, budgetMonthStart } from './analyticsPeriod'
import { addDaysIso, defaultBudgetMonth, priorBudgetMonth } from './dates'
import { computeMonthlyTotals } from './monthlyTotals'
import { spendingAgainstLast } from './spendingByDay'

const txn = (over: Partial<Transaction>) => makeTransaction({ budgetMonth: '2026-03', date: '2026-03-01', ...over })

describe('spending by day', () => {
  it('adds a day to the next, takes a refund off, and leaves out income, investments and cancelled rows', () => {
    const { current } = spendingAgainstLast(
      [
        txn({ date: '2026-03-01', amountCents: 1_000 }),
        txn({ date: '2026-03-03', amountCents: 500 }),
        // Larger than that day's spending: the line goes down.
        txn({ date: '2026-03-03', amountCents: 1_200, type: 'refund' }),
        txn({ date: '2026-03-04', amountCents: 9_999, type: 'income' }),
        txn({ date: '2026-03-04', amountCents: 9_999, type: 'investment' }),
        txn({ date: '2026-03-04', amountCents: 9_999, status: 'cancelled', cancelled: true }),
        txn({ date: '2026-03-05', amountCents: 50 }),
      ],
      { month: '2026-03', today: '2026-03-05' },
    )
    expect(current.runningCents).toEqual([1_000, 1_000, 300, 300, 350])
    expect(current.laterCents).toBe(0)
  })

  it('stops at today, and counts there what is dated after it', () => {
    const { phase, current } = spendingAgainstLast(
      [txn({ date: '2026-03-02', amountCents: 100 }), txn({ date: '2026-03-31', amountCents: 40 })],
      { month: '2026-03', today: '2026-03-04' },
    )
    expect(phase).toBe('open')
    expect(current).toMatchObject({ runningCents: [0, 100, 100, 140], laterCents: 40, daysInMonth: 31 })
  })

  it('counts forecast rows only when asked to', () => {
    const rows = [txn({ amountCents: 100 }), txn({ amountCents: 30, status: 'forecast' })]
    const options = { month: '2026-03', today: '2026-03-01' }
    expect(spendingAgainstLast(rows, options).current.runningCents).toEqual([100])
    expect(spendingAgainstLast(rows, { ...options, includeForecast: true }).current.runningCents).toEqual([130])
  })

  it('draws a month that is over to its last day, and one that has not begun as its first', () => {
    const rows = [
      txn({ budgetMonth: '2026-02', date: '2026-02-28', amountCents: 70 }),
      txn({ budgetMonth: '2026-05', date: '2026-05-20', amountCents: 90 }),
    ]
    const closed = spendingAgainstLast(rows, { month: '2026-02', today: '2026-03-15' })
    expect(closed.phase).toBe('closed')
    expect(closed.current.runningCents).toHaveLength(28)
    expect(closed.current.runningCents.slice(-2)).toEqual([0, 70])
    const ahead = spendingAgainstLast(rows, { month: '2026-05', today: '2026-03-15' })
    expect(ahead).toMatchObject({ phase: 'ahead', current: { runningCents: [90], laterCents: 90 } })
  })

  it('has no month before the first one, and none where nothing in it counts', () => {
    const options = { month: '2026-03', today: '2026-03-02' }
    expect(spendingAgainstLast([txn({})], options).previous).toBeNull()
    expect(spendingAgainstLast([], options).current.runningCents).toEqual([0, 0])
    const cancelled = txn({ budgetMonth: '2026-02', date: '2026-02-02', status: 'cancelled', cancelled: true })
    expect(spendingAgainstLast([cancelled], options).previous).toBeNull()
  })

  it('puts a row moved in from another date on the nearest day, so none is lost', () => {
    const { current } = spendingAgainstLast(
      [txn({ date: '2026-01-20', amountCents: 10 }), txn({ date: '2026-06-01', amountCents: 5 })],
      { month: '2026-03', today: '2026-04-20' },
    )
    expect(current.runningCents[0]).toBe(10)
    expect(current.runningCents.at(-1)).toBe(15)
  })
})

/** A small repeatable random source, so a failure can be run again. */
function randomFrom(seed: number) {
  let s = seed
  return (below: number) => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((s / 2_147_483_648) * below)
  }
}

describe('the ends of both lines, over many ledgers', () => {
  const TYPES = ['expense', 'expense', 'expense', 'refund', 'income', 'investment'] as const
  const STATUSES = ['posted', 'posted', 'forecast', 'cancelled'] as const

  it('are the Expenses figures of the two months, to the cent', () => {
    const phases = new Set<string>()
    const lengths = new Set<number>()
    for (let seed = 1; seed <= 600; seed++) {
      const pick = randomFrom(seed)
      const rolloverDay = [1, 1, 13, 25, 28][pick(5)]!
      const today = addDaysIso('2024-01-01', pick(1_000))
      const month = defaultBudgetMonth(addDaysIso(today, pick(200) - 140), rolloverDay)
      const prior = priorBudgetMonth(month)
      const rows = Array.from({ length: pick(40) }, (_, id) => {
        const budgetMonth = [month, month, prior, '2023-06'][pick(4)]!
        const status = STATUSES[pick(4)]!
        return makeTransaction({
          id: id + 1,
          budgetMonth,
          date: addDaysIso(budgetMonthStart(budgetMonth, rolloverDay), pick(38) - 3),
          type: TYPES[pick(6)]!,
          status,
          cancelled: status === 'cancelled',
          amountCents: pick(200_000) + 1,
        })
      })
      const includeForecast = pick(2) === 0
      const totals = computeMonthlyTotals(rows, { includeForecast })
      const { phase, current, previous } = spendingAgainstLast(rows, { month, today, rolloverDay, includeForecast })
      expect(current.runningCents.at(-1), `seed ${seed}`).toBe(totals.get(month)?.expensesCents ?? 0)
      expect(previous?.runningCents.at(-1), `seed ${seed}, before`).toBe(totals.get(prior)?.expensesCents)
      if (previous) expect(previous.runningCents).toHaveLength(budgetMonthLength(prior, rolloverDay))
      phases.add(phase)
      lengths.add(current.daysInMonth)
    }
    expect([...phases].sort()).toEqual(['ahead', 'closed', 'open'])
    expect([...lengths].sort()).toEqual([28, 29, 30, 31])
  })
})
