import {
  addDaysIso,
  budgetMonthStart,
  formatCents,
  fullMonthLabel,
  shortDateLabel,
  type MoneyFormat,
  type SpendingAgainstLast,
  type SpendingByDay,
} from '#src/engine/index.ts'
import type { TooltipLine } from '#src/ui/charts/ChartTooltip.tsx'

/** The two lines' colours: the month in view, and the month before it behind it. */
export const CURRENT_COLOR = 'var(--color-accent)'
export const PREVIOUS_COLOR = 'var(--color-text-muted)'

/** Days between two labels on the axis. */
const LABEL_EVERY = 5

/** "December" from "2026-12". The header says which year. */
export function monthName(month: string): string {
  return fullMonthLabel(month).split(' ')[0]!
}

/** How many days the axis has: the longer of the two months, so neither line is cut. */
export function axisDays({ current, previous }: SpendingAgainstLast): number {
  return Math.max(current.daysInMonth, previous?.daysInMonth ?? 0)
}

/** The axis' labels, the day of the month every five days; '' where there is none. */
export function dayLabels(
  data: SpendingAgainstLast,
  rolloverDay: number,
): string[] {
  const start = budgetMonthStart(data.current.month, rolloverDay)
  return Array.from({ length: axisDays(data) }, (_, i) =>
    i % LABEL_EVERY === 0 && i < data.current.daysInMonth ? String(Number(addDaysIso(start, i).slice(8))) : '',
  )
}

function lineAt(
  { month, daysInMonth, runningCents }: SpendingByDay,
  day: number,
  color: string,
  format: MoneyFormat,
): TooltipLine {
  const label = monthName(month)
  const there = runningCents[day]
  if (there !== undefined) return { label, value: formatCents(there, format), color }
  // Past its last day a whole month has nothing to add: what it came to. One under way has no figure yet.
  return runningCents.length === daysInMonth
    ? { label: `${label}, whole month`, value: formatCents(runningCents.at(-1)!, format), color }
    : { label, value: 'not yet', status: true, color }
}

/** What the card says for a day of the axis (0 is the first): what each month had come to by then. */
export function readingAt(
  { current, previous }: SpendingAgainstLast,
  day: number,
  rolloverDay: number,
  format: MoneyFormat,
): { title: string; lines: TooltipLine[] } {
  const lines = [lineAt(current, day, CURRENT_COLOR, format)]
  if (previous) lines.push({ ...lineAt(previous, day, PREVIOUS_COLOR, format), dashed: true })
  const date = addDaysIso(budgetMonthStart(current.month, rolloverDay), day)
  return { title: day < current.daysInMonth ? `By ${shortDateLabel(date)}` : `By day ${day + 1}`, lines }
}

export interface KeyEntry {
  label: string
  cents: number
}

/** The two lines named over the chart, each with one figure: like for like while the month is under way. */
export function keyOf({ phase, current, previous }: SpendingAgainstLast): {
  current: KeyEntry
  previous: KeyEntry | null
} {
  const name = monthName(current.month)
  const suffix = { open: ' so far', closed: '', ahead: ', entered ahead' }[phase]
  const own = { label: `${name}${suffix}`, cents: current.runningCents.at(-1)! }
  if (!previous) return { current: own, previous: null }
  const before = monthName(previous.month)
  const total = previous.runningCents.at(-1)!
  if (phase !== 'open') return { current: own, previous: { label: before, cents: total } }
  const sameDay = previous.runningCents[current.runningCents.length - 1] ?? total
  return { current: own, previous: { label: `${before} by the same day`, cents: sameDay } }
}
