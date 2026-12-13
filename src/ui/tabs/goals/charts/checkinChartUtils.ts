import type { ScatterPoint } from '#src/ui/charts/linearScale.ts'
import type { TooltipLine } from '#src/ui/charts/ChartTooltip.tsx'
import type { MoneyFormat } from '#src/engine/money.ts'
import {
  checkinInvestedCents,
  nominalToReal,
  planValueAt,
  planValueBefore,
  shortDateLabel,
  yearOffsetFromDate,
  type PlanLine,
} from '#src/engine/index.ts'
import type { WealthAccount, WealthCheckin } from '#src/types.ts'
import { formatMoneyShort } from '../chartTheme'

/**
 * Check-ins as chart points, in the plan's money like its line: a balance exactly on plan
 * sits on it. Those before the plan starts or past the window are left out, and x is in
 * steps of the chart's axis.
 */
export function realCheckinPoints(
  checkins: WealthCheckin[],
  accounts: WealthAccount[],
  planStartDate: string,
  windowYears: number,
  stepYears: number,
  inflationRate: number,
): ScatterPoint[] {
  return realCheckinReadings(checkins, accounts, planStartDate, windowYears, stepYears, inflationRate).map(
    ({ xIndex, value, label }) => ({ xIndex, value, label }),
  )
}

/** A check-in as the plan chart places it, with its years from the plan start, for reading the plan on its day. */
export interface CheckinReading extends ScatterPoint {
  label: string
  offsetYears: number
}

/** `realCheckinPoints`, each with the years from the plan start it was placed by. */
export function realCheckinReadings(
  checkins: WealthCheckin[],
  accounts: WealthAccount[],
  planStartDate: string,
  windowYears: number,
  stepYears: number,
  inflationRate: number,
): CheckinReading[] {
  return checkins.flatMap((c) => {
    const offset = yearOffsetFromDate(planStartDate, c.checkinDate)
    if (offset === null || offset < 0 || offset > windowYears) return []
    const value = nominalToReal(checkinInvestedCents(c, accounts), planStartDate, c.checkinDate, inflationRate)
    return [{ xIndex: offset / stepYears, value, label: shortDateLabel(c.checkinDate), offsetYears: offset }]
  })
}

/**
 * Where the plan chart's tooltip stops: on every step of its axis, where the plan's line has a value of its own, and on
 * every check-in, on its own day. A step a check-in sits exactly on is the check-in's, which says the same and more.
 * In order along the axis; at one place, check-ins in their own order.
 */
export type PlanStop = { kind: 'step'; index: number } | { kind: 'reading'; reading: CheckinReading }

export function planStops(
  places: number,
  readings: readonly CheckinReading[],
): PlanStop[] {
  // A check-in on an anniversary is placed by a division that can miss the whole step by a rounding error.
  const taken = (index: number) => readings.some((r) => Math.abs(r.xIndex - index) < ON_STEP)
  const all: PlanStop[] = [
    ...Array.from({ length: places }, (_, index) => ({ kind: 'step' as const, index })).filter((s) => !taken(s.index)),
    ...readings.map((reading) => ({ kind: 'reading' as const, reading })),
  ]
  // Stable, so check-ins at one place keep their order.
  return all.sort((a, b) => placeOfStop(a) - placeOfStop(b))
}

const ON_STEP = 1e-6

/** Where a stop is on the axis. */
export const placeOfStop = (s: PlanStop): number => (s.kind === 'step' ? s.index : s.reading.xIndex)

/**
 * The reading nearest a step. Within half a step it is the step's own; further away it
 * is still the nearest thing to say, named by its date so it does not pass for a reading
 * taken there. Null only when there are no readings at all.
 */
export function nearestScatter(
  points: ScatterPoint[],
  index: number,
): { value: number; on: string | null } | null {
  let best: ScatterPoint | null = null
  let bestDist = Infinity
  for (const p of points) {
    const d = Math.abs(p.xIndex - index)
    if (d < bestDist) {
      best = p
      bestDist = d
    }
  }
  if (!best) return null
  return { value: best.value, on: bestDist <= 0.5 ? null : (best.label ?? null) }
}

export { pointSeriesValueAt } from '#src/ui/charts/linearScale.ts'

/** A tooltip label, with the reading's date when it is not the step's own. */
export function readingLabel(
  label: string,
  on: string | null,
): string {
  return on ? `${label}, ${on}` : label
}

export function nearestScatterValue(
  points: ScatterPoint[],
  index: number,
): number | null {
  let best: ScatterPoint | null = null
  let bestDist = Infinity
  for (const p of points) {
    const d = Math.abs(p.xIndex - index)
    if (d <= 0.5 && d < bestDist) {
      best = p
      bestDist = d
    }
  }
  return best?.value ?? null
}

/** The plan's line or lines on a day: what it reached the day before and that day, where a payment or event lands. */
function planLines(
  plan: number,
  before: number | undefined,
  format: MoneyFormat,
  planColor: string | undefined,
): TooltipLine[] {
  // Where the plan steps, a reading just before it is on the higher side, so both are given.
  return before !== undefined && before !== plan
    ? [
        { label: 'Plan, the day before', value: formatMoneyShort(before, format), color: planColor },
        { label: 'Plan, that day', value: formatMoneyShort(plan, format), color: planColor },
      ]
    : [{ label: 'Plan', value: formatMoneyShort(plan, format), color: planColor }]
}

/**
 * A check-in's own tooltip: its day, the plan on that day, and the check-in. The plan is read from its line with the
 * helpers the chart's steps are sampled with (`windowSeries`), at the check-in's own years from the start, so it is
 * the value the drawn line passes through there. A day past the plan's last year has no plan to give.
 */
export function readingTooltip(
  reading: CheckinReading,
  line: PlanLine,
  format: MoneyFormat,
  planColor?: string,
  actualColor?: string,
): { title: string; lines: TooltipLine[] } {
  const plan = planValueAt(line, reading.offsetYears)
  const before = planValueBefore(line, reading.offsetYears) ?? undefined
  return {
    title: reading.label,
    lines: [
      ...(plan === null ? [] : planLines(plan, before, format, planColor)),
      { label: 'Actual', value: formatMoneyShort(reading.value, format), color: actualColor },
    ],
  }
}

export function buildCheckinTooltip(
  i: number,
  titles: string[],
  planValues: number[],
  scatterPoints: ScatterPoint[],
  format: MoneyFormat,
  planColor?: string,
  actualColor?: string,
  /** What the plan reached before a payment or event on each step, where it steps (see `windowSeries`). */
  preStep?: number[],
): { title: string; lines: TooltipLine[] } {
  const plan = planValues[i] ?? 0
  const lines = planLines(plan, preStep?.[i], format, planColor)
  const actual = nearestScatter(scatterPoints, i)
  if (actual !== null) {
    lines.push({
      label: readingLabel('Actual', actual.on),
      value: formatMoneyShort(actual.value, format),
      color: actualColor,
    })
  }
  return { title: titles[i] ?? String(i), lines }
}
