/**
 * A budget month's spending as a running total, one figure a day.
 *
 * What a row adds is `computeMonthlyTotals`' answer for it, so the last day drawn is, to the cent, the Expenses figure
 * for the same rows and options: net of refunds, by budget month, without investments or cancelled rows. This file only
 * says which day a row falls on.
 */
import type { Transaction } from '../types'
import { budgetMonthLength, budgetMonthStart, sameDaysCut } from './analyticsPeriod'
import { daysBetween, defaultBudgetMonth, priorBudgetMonth, shiftBudgetMonth, sortedMonths } from './dates'
import { averageMonthlyCents } from './goals'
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
  { rolloverDay, includeForecast = false }: MonthlyTotalsOptions & { rolloverDay?: number | undefined },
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

/** How many months a typical month is made of, at most. */
export const TYPICAL_MONTHS = 6

export interface TypicalSpending {
  /** The months it is the mean of, oldest first: two at least. */
  months: string[]
  /** How many days the longest of them has, which is how far the line runs. */
  daysInMonth: number
  /** The mean of their running totals at the end of each day. A month that is over by then counts whole. */
  runningCents: number[]
}

/**
 * The months a typical month may be made of: the `TYPICAL_MONTHS` before `month` that are over, oldest first. A month
 * that has not begun is set against those before the one under way, which is not a month's spending yet.
 *
 * `firstMonth` is the ledger's first, and never one of them: whoever began part-way through it has only the end of it,
 * which nothing in the rows tells from a cheap month.
 */
export function monthsBeforeOver(
  month: string,
  today: string,
  firstMonth: string | undefined,
  rolloverDay?: number,
): string[] {
  const openMonth = defaultBudgetMonth(today, rolloverDay)
  const from = month < openMonth ? month : openMonth
  return Array.from({ length: TYPICAL_MONTHS }, (_, i) => shiftBudgetMonth(from, i - TYPICAL_MONTHS)).filter(
    (before) => firstMonth === undefined || before > firstMonth,
  )
}

/**
 * A typical month day by day: the mean of `months`, each whole. One with nothing spent in it says nothing of a month's
 * spending and is left out, as it is from the cash reserve's average, and fewer than two months are not an average: null.
 * Its last day is the mean of those months' Expenses figures, to the cent.
 */
export function typicalSpending(
  transactions: Transaction[],
  months: readonly string[],
  options: MonthlyTotalsOptions & { rolloverDay?: number | undefined },
): TypicalSpending | null {
  const whole = sortedMonths(months)
    .map((month) => {
      const rows = transactions.filter((t) => t.budgetMonth === month)
      return runningTotal(rows, month, budgetMonthLength(month, options.rolloverDay), options)
    })
    .filter(({ runningCents }) => runningCents.at(-1) !== 0)
  if (whole.length < 2) return null
  const daysInMonth = Math.max(...whole.map((m) => m.daysInMonth))
  return {
    months: whole.map((m) => m.month),
    daysInMonth,
    runningCents: Array.from({ length: daysInMonth }, (_, day) =>
      averageMonthlyCents(whole.map(({ runningCents }) => runningCents[Math.min(day, runningCents.length - 1)]!)),
    ),
  }
}
