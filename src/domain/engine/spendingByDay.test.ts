import { describe, expect, it } from 'vitest'
import { makeTransaction } from '#src/testing/factories.ts'
import type { Transaction } from '../types'
import { budgetMonthLength, budgetMonthStart } from './analyticsPeriod'
import { addDaysIso, daysBetween, defaultBudgetMonth, priorBudgetMonth, shiftBudgetMonth } from './dates'
import { computeMonthlyTotals } from './monthlyTotals'
import { averageMonthlyCents } from './goals'
import { TYPICAL_MONTHS, monthsBeforeOver, spendingAgainstLast, typicalSpending } from './spendingByDay'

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

describe('the months a typical month may be made of', () => {
  it('are the six before the month under way, oldest first, over a new year', () => {
    expect(monthsBeforeOver('2026-03', '2026-03-10', undefined)).toEqual([
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ])
  })

  it('are the six before a month that is over, whatever came after it', () => {
    expect(monthsBeforeOver('2025-08', '2026-03-10', undefined)).toEqual(
      monthsBeforeOver('2025-08', '2025-08-01', undefined),
    )
    expect(monthsBeforeOver('2025-08', '2026-03-10', undefined).at(-1)).toBe('2025-07')
  })

  it('leave out the month under way for one that has not begun', () => {
    expect(monthsBeforeOver('2026-06', '2026-03-10', undefined)).toEqual(
      monthsBeforeOver('2026-03', '2026-03-10', undefined),
    )
  })

  it('go by the day the budget month turns', () => {
    // From the 25th a day belongs to the next month: on 26 December the month under way is January.
    expect(monthsBeforeOver('2027-01', '2026-12-26', undefined, 25).at(-1)).toBe('2026-12')
    expect(monthsBeforeOver('2027-01', '2026-12-24', undefined, 25).at(-1)).toBe('2026-11')
    expect(monthsBeforeOver('2027-01', '2026-12-26', undefined, 25)).toHaveLength(TYPICAL_MONTHS)
  })

  it('never have the first month of the ledger among them, nor one before it', () => {
    const from = (firstMonth: string) => monthsBeforeOver('2026-03', '2026-03-10', firstMonth)
    // Older than the six: nothing to leave out.
    expect(from('2025-08')).toEqual(monthsBeforeOver('2026-03', '2026-03-10', undefined))
    expect(from('2025-09')).toEqual(['2025-10', '2025-11', '2025-12', '2026-01', '2026-02'])
    expect(from('2025-12')).toEqual(['2026-01', '2026-02'])
    expect(from('2026-01')).toEqual(['2026-02'])
    expect(from('2026-02')).toEqual([])
    expect(from('2026-03')).toEqual([])
    expect(monthsBeforeOver('2026-06', '2026-03-10', '2026-01')).toEqual(['2026-02'])
  })
})

describe('a typical month', () => {
  const on = (
    date: string,
    amountCents: number,
    over: Partial<Transaction> = {},
  ) => txn({ date, budgetMonth: date.slice(0, 7), amountCents, ...over })

  it('is the mean of the months at each day, and a month that is over by then counts whole', () => {
    const typical = typicalSpending(
      [
        on('2026-01-01', 1_000),
        on('2026-01-31', 3_000),
        on('2026-02-02', 600),
        on('2026-02-28', 400),
        on('2024-02-29', 5_000),
      ],
      ['2026-01', '2026-02', '2024-02'],
      {},
    )!
    expect(typical.months).toEqual(['2024-02', '2026-01', '2026-02'])
    expect(typical.daysInMonth).toBe(31)
    expect(typical.runningCents).toHaveLength(31)
    // Day 1: 1.000, 0 and 0. Day 2: 1.000, 600 and 0.
    expect(typical.runningCents.slice(0, 2)).toEqual([333, 533])
    // Day 28: February 2026 is whole (1.000); the leap February still has a day to go.
    expect(typical.runningCents[27]).toBe(667)
    // Day 29: the leap February is whole (5.000). Day 30: nothing new. Day 31: January is whole (4.000).
    expect(typical.runningCents.slice(28)).toEqual([2_333, 2_333, 3_333])
  })

  it('goes down on a day whose refunds are larger than its spending', () => {
    const typical = typicalSpending(
      [on('2026-04-01', 1_000), on('2026-04-02', 700, { type: 'refund' }), on('2026-06-01', 2_000)],
      ['2026-04', '2026-06'],
      {},
    )!
    expect(typical.runningCents.slice(0, 2)).toEqual([1_500, 1_150])
    expect(typical.runningCents.at(-1)).toBe(1_150)
  })

  it('leaves out a month with nothing spent in it, and is no average of fewer than two', () => {
    const rows = [
      on('2026-01-05', 1_000),
      on('2026-02-05', 9_999, { type: 'income' }),
      on('2026-03-05', 400, { status: 'cancelled', cancelled: true }),
      on('2026-04-05', 3_000),
    ]
    const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']
    expect(typicalSpending(rows, months, {})).toMatchObject({ months: ['2026-01', '2026-04'] })
    expect(typicalSpending(rows, months, {})!.runningCents.at(-1)).toBe(2_000)
    expect(typicalSpending(rows, ['2026-01', '2026-02', '2026-03'], {})).toBeNull()
    expect(typicalSpending(rows, ['2026-04'], {})).toBeNull()
    expect(typicalSpending(rows, [], {})).toBeNull()
    expect(typicalSpending([], months, {})).toBeNull()
  })

  it('reads only the months it is given, each once', () => {
    const rows = [on('2026-01-05', 1_000), on('2026-02-05', 2_000), on('2026-03-05', 90_000)]
    const typical = typicalSpending(rows, ['2026-02', '2026-01', '2026-02'], {})!
    expect(typical.months).toEqual(['2026-01', '2026-02'])
    expect(typical.runningCents.at(-1)).toBe(1_500)
  })

  it('counts a card charge still to be paid only when asked to, as the figure does', () => {
    const rows = [on('2026-01-05', 1_000), on('2026-02-05', 2_000), on('2026-02-06', 500, { status: 'forecast' })]
    const months = ['2026-01', '2026-02']
    expect(typicalSpending(rows, months, {})!.runningCents.at(-1)).toBe(1_500)
    expect(typicalSpending(rows, months, { includeForecast: true })!.runningCents.at(-1)).toBe(1_750)
  })

  it('rounds half a cent as the other averages do', () => {
    const rows = [on('2026-01-05', 100), on('2026-02-05', 101)]
    expect(typicalSpending(rows, ['2026-01', '2026-02'], {})!.runningCents.at(-1)).toBe(averageMonthlyCents([100, 101]))
  })
})

describe('a typical month, over many ledgers', () => {
  const TYPES = ['expense', 'expense', 'expense', 'refund', 'income', 'investment'] as const
  const STATUSES = ['posted', 'posted', 'forecast', 'cancelled'] as const

  it('ends on the mean of the Expenses figures, and is at every day the mean of what each month had come to', () => {
    const counts = new Set<number>()
    const lengths = new Set<number>()
    let down = 0
    for (let seed = 1; seed <= 400; seed++) {
      const pick = randomFrom(seed)
      const rolloverDay = [1, 1, 13, 25, 28][pick(5)]!
      const includeForecast = pick(2) === 0
      const newest = defaultBudgetMonth(addDaysIso('2023-06-01', pick(900)), rolloverDay)
      // Up to thirteen months, some of them empty, and one far off that must never be read.
      const span = Array.from({ length: [0, 1, 2, 6, 13][pick(5)]! }, (_, i) => shiftBudgetMonth(newest, -i))
      const rows = span.flatMap((budgetMonth, m) =>
        Array.from({ length: pick(4) === 0 ? 0 : pick(12) }, (_, i) => {
          const status = STATUSES[pick(4)]!
          return makeTransaction({
            id: m * 100 + i + 1,
            budgetMonth,
            date: addDaysIso(budgetMonthStart(budgetMonth, rolloverDay), pick(38) - 3),
            type: TYPES[pick(6)]!,
            status,
            cancelled: status === 'cancelled',
            amountCents: pick(200_000) + 1,
          })
        }),
      )
      rows.push(makeTransaction({ id: 9_999, budgetMonth: '2019-01', date: '2019-01-05', amountCents: 77 }))
      const asked = span.filter(() => pick(5) !== 0)
      const totals = computeMonthlyTotals(rows, { includeForecast })
      const spentIn = asked.filter((month) => (totals.get(month)?.expensesCents ?? 0) !== 0).sort()
      const typical = typicalSpending(rows, asked, { rolloverDay, includeForecast })
      counts.add(spentIn.length)
      if (spentIn.length < 2) {
        expect(typical, `seed ${seed}`).toBeNull()
        continue
      }
      expect(typical!.months, `seed ${seed}`).toEqual(spentIn)
      expect(typical!.runningCents.at(-1), `seed ${seed}`).toBe(
        averageMonthlyCents(spentIn.map((month) => totals.get(month)!.expensesCents)),
      )
      // Each day again, from the rows themselves: what counts, on the day it falls on, up to that day.
      const longest = Math.max(...spentIn.map((month) => budgetMonthLength(month, rolloverDay)))
      expect(typical!.runningCents, `seed ${seed}`).toHaveLength(longest)
      for (let day = 0; day < longest; day++) {
        const each = spentIn.map((month) => {
          const last = budgetMonthLength(month, rolloverDay) - 1
          const start = budgetMonthStart(month, rolloverDay)
          const counted = rows.filter(
            (t) =>
              t.budgetMonth === month &&
              (t.type === 'expense' || t.type === 'refund') &&
              (t.status === 'posted' || (includeForecast && t.status === 'forecast')) &&
              Math.min(Math.max(daysBetween(start, t.date), 0), last) <= day,
          )
          return counted.reduce((sum, t) => sum + (t.type === 'refund' ? -t.amountCents : t.amountCents), 0)
        })
        expect(typical!.runningCents[day], `seed ${seed}, day ${day + 1}`).toBe(averageMonthlyCents(each))
      }
      if (typical!.runningCents.some((cents, day) => day > 0 && cents < typical!.runningCents[day - 1]!)) down += 1
      spentIn.forEach((month) => lengths.add(budgetMonthLength(month, rolloverDay)))
    }
    expect([...lengths].sort()).toEqual([28, 29, 30, 31])
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(10)
    expect(counts.has(0) && counts.has(1) && counts.has(2)).toBe(true)
    expect(down).toBeGreaterThan(0)
  })
})
