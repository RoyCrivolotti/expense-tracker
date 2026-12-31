import {
  addDaysIso,
  budgetMonthStart,
  formatCents,
  fullMonthLabel,
  shortDateLabel,
  type MoneyFormat,
  type SpendingAgainstLast,
  type SpendingByDay,
  type TypicalSpending,
} from '#src/engine/index.ts'
import type { TooltipLine } from '#src/ui/charts/ChartTooltip.tsx'

/** The two lines' colours: the month in view, and what it is set against behind it. */
export const CURRENT_COLOR = 'var(--color-accent)'
export const PREVIOUS_COLOR = 'var(--color-text-muted)'

/** Days between two labels on the axis. */
const LABEL_EVERY = 5

/** "December" from "2026-12". The header says which year. */
export function monthName(month: string): string {
  return fullMonthLabel(month).split(' ')[0]!
}

/** What the dashed line is of: the month before, or a typical month. */
export type Compared = SpendingByDay | TypicalSpending

/** The month in view and what it is set against, if anything. */
export interface MonthLines {
  phase: SpendingAgainstLast['phase']
  current: SpendingByDay
  compared: Compared | null
}

/** "November", or "6-month average": what the dashed line is, and of how many months. */
export function comparedName(compared: Compared): string {
  return 'months' in compared ? `${compared.months.length}-month average` : monthName(compared.month)
}

/** How many days the axis has: the longer of the two lines, so neither is cut. */
export function axisDays({ current, compared }: MonthLines): number {
  return Math.max(current.daysInMonth, compared?.daysInMonth ?? 0)
}

/** The axis' labels, the day of the month every five days; '' where there is none. */
export function dayLabels(
  data: MonthLines,
  rolloverDay: number,
): string[] {
  const start = budgetMonthStart(data.current.month, rolloverDay)
  return Array.from({ length: axisDays(data) }, (_, i) =>
    i % LABEL_EVERY === 0 && i < data.current.daysInMonth ? String(Number(addDaysIso(start, i).slice(8))) : '',
  )
}

function lineAt(
  label: string,
  { daysInMonth, runningCents }: Compared,
  day: number,
  color: string,
  format: MoneyFormat,
): TooltipLine {
  const there = runningCents[day]
  if (there !== undefined) return { label, value: formatCents(there, format), color }
  // Past its last day a whole month has nothing to add: what it came to. One under way has no figure yet.
  return runningCents.length === daysInMonth
    ? { label: `${label}, whole month`, value: formatCents(runningCents.at(-1)!, format), color }
    : { label, value: 'not yet', status: true, color }
}

/** What the card says for a day of the axis (0 is the first): what each line had come to by then. */
export function readingAt(
  { current, compared }: MonthLines,
  day: number,
  rolloverDay: number,
  format: MoneyFormat,
): { title: string; lines: TooltipLine[] } {
  const lines = [lineAt(monthName(current.month), current, day, CURRENT_COLOR, format)]
  if (compared) lines.push({ ...lineAt(comparedName(compared), compared, day, PREVIOUS_COLOR, format), dashed: true })
  const date = addDaysIso(budgetMonthStart(current.month, rolloverDay), day)
  return { title: day < current.daysInMonth ? `By ${shortDateLabel(date)}` : `By day ${day + 1}`, lines }
}

export interface KeyEntry {
  label: string
  cents: number
}

/** The two lines named over the chart, each with one figure: like for like while the month is under way. */
export function keyOf({ phase, current, compared }: MonthLines): {
  current: KeyEntry
  compared: KeyEntry | null
} {
  const name = monthName(current.month)
  const suffix = { open: ' so far', closed: '', ahead: ', entered ahead' }[phase]
  const own = { label: `${name}${suffix}`, cents: current.runningCents.at(-1)! }
  if (!compared) return { current: own, compared: null }
  const against = comparedName(compared)
  const total = compared.runningCents.at(-1)!
  if (phase !== 'open') return { current: own, compared: { label: against, cents: total } }
  const sameDay = compared.runningCents[current.runningCents.length - 1] ?? total
  return { current: own, compared: { label: `${against} by the same day`, cents: sameDay } }
}
