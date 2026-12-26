/**
 * A budget month's spending as a running total, one figure a day.
 *
 * What a row adds is `computeMonthlyTotals`' answer for it, so the last day drawn is, to the cent, the Expenses figure
 * for the same rows and options: net of refunds, by budget month, without investments or cancelled rows. This file only
 * says which day a row falls on.
 */
import type { Transaction } from '../types'
import { budgetMonthLength, budgetMonthStart, sameDaysCut } from './analyticsPeriod'
import { daysBetween, defaultBudgetMonth, priorBudgetMonth } from './dates'
import { computeMonthlyTotals, type MonthlyTotalsOptions } from './monthlyTotals'

export interface SpendingByDay {
  month: string
  /** How many days the budget month has. */
  daysInMonth: number
  /** The running total at the end of each day drawn, day 1 first. Shorter than the month while it is under way. */
  runningCents: number[]
  /** What the last day drawn holds that is dated after it: a charge entered ahead counts in the month from now. */
  laterCents: number
}

export interface SpendingAgainstLast {
  /** Under way, over, or not begun. */
  phase: 'open' | 'closed' | 'ahead'
  current: SpendingByDay
  /** The month before, whole; null when nothing in it counts. */
  previous: SpendingByDay | null
}

export interface SpendingByDayOptions extends MonthlyTotalsOptions {
  month: string
  today: string
  rolloverDay?: number | undefined
}

/**
 * One month's running total over its first `drawn` days. A row dated outside them still counts in the month, as it does
 * in the totals, so it is put on the nearest day drawn: one moved in from an earlier date on the first, one dated ahead
 * on the last.
 */
function runningTotal(
  rows: Transaction[],
  month: string,
  drawn: number,
  { rolloverDay, includeForecast = false }: SpendingByDayOptions,
): SpendingByDay {
  const start = budgetMonthStart(month, rolloverDay)
  const spent = (some: Transaction[]) => computeMonthlyTotals(some, { includeForecast }).get(month)?.expensesCents ?? 0
  const days: Transaction[][] = Array.from({ length: drawn }, () => [])
  const later: Transaction[] = []
  for (const row of rows) {
    const day = daysBetween(start, row.date)
    if (day >= drawn) later.push(row)
    days[Math.min(Math.max(day, 0), drawn - 1)]!.push(row)
  }
  let sum = 0
  const runningCents = days.map((day) => (sum += spent(day)))
  return {
    month,
    daysInMonth: budgetMonthLength(month, rolloverDay),
    runningCents,
    laterCents: spent(later),
  }
}

/**
 * A month's spending day by day and the month before it. The month under way is drawn to today, a month that is over to
 * its end, and one that has not begun as its first day alone, holding what is already entered for it.
 */
export function spendingAgainstLast(
  transactions: Transaction[],
  options: SpendingByDayOptions,
): SpendingAgainstLast {
  const { month, today, rolloverDay, includeForecast = false } = options
  const openMonth = defaultBudgetMonth(today, rolloverDay)
  const cut = sameDaysCut(month, today, openMonth, rolloverDay)
  const phase = cut ? 'open' : month > openMonth ? 'ahead' : 'closed'
  const whole = budgetMonthLength(month, rolloverDay)
  const drawn = phase === 'ahead' ? 1 : (cut?.elapsedDays ?? whole)
  const prior = priorBudgetMonth(month)
  const rowsOf = (m: string) => transactions.filter((t) => t.budgetMonth === m)
  const priorRows = rowsOf(prior)
  return {
    phase,
    current: runningTotal(rowsOf(month), month, drawn, options),
    previous: computeMonthlyTotals(priorRows, { includeForecast }).has(prior)
      ? runningTotal(priorRows, prior, budgetMonthLength(prior, rolloverDay), options)
      : null,
  }
}
