import { formatCentsCompact, type MoneyFormat } from '#src/engine/money.ts'
import { innerSize, monthLabel, yAt } from '#src/ui/charts/chartLayout.ts'
import type { TrendModel, TrendPoint } from './trendChartModel'

export interface TrendExtremes {
  high: TrendPoint
  low: TrendPoint
  /** Whether a month that is not over is below the low, so that the low is only that of the finished months. */
  ofFinished: boolean
}

/**
 * The months with the highest and the lowest spending, the most recent of each where an amount repeats. A month that is
 * not over (`openMonth` and any after it) can be the highest and never the lowest: its spending is low because it is
 * unfinished. Null where the two read the same on the axis, which leaves nothing to tell apart.
 */
export function trendExtremes(
  points: readonly TrendPoint[],
  openMonth: string,
  format: (cents: number) => string,
): TrendExtremes | null {
  let high: TrendPoint | null = null
  let low: TrendPoint | null = null
  for (const p of points) {
    if (!high || p.spendCents >= high.spendCents) high = p
    if (p.month < openMonth && (!low || p.spendCents <= low.spendCents)) low = p
  }
  if (!high || !low || format(high.spendCents) === format(low.spendCents)) return null
  const least = low.spendCents
  return { high, low, ofFinished: points.some((p) => p.month >= openMonth && p.spendCents < least) }
}

/** The height a figure on the axis takes, in the drawing's units: two whose middles are closer than this run together. */
export const AXIS_LABEL_HEIGHT = 12

export interface TrendRule {
  which: 'high' | 'low'
  /** What the rule stands for, which is what its figure says. */
  cents: number
  y: number
  /** Where the middle of its figure is: the rule's own height or a little off it, and null with no room (`trendRules`). */
  labelY: number | null
}

/**
 * The two rules and their figures on the axis. Where the two are too close for both figures at their own heights, the
 * high's moves up and the low's down by the same amount, so each is still beside its own rule and the two stay whole.
 *
 * The bars stand on the axis' zero, so its amount stays: a figure that would run into it moves up to clear it. Where that
 * would send the high's figure further from its rule than a close pair does, it could be read as the amount of the next
 * gridline, and the low's figure is left out instead. So it is where it would stand nearer to the average line than to its
 * own rule, and be read as the average. Its rule stays. A low that reads as zero is that amount, in its place.
 *
 * The high's figure needs no such check: it only ever moves up, and the average is never above the highest month.
 */
export function trendRules(
  { high, low }: TrendExtremes,
  { maxVal, avgSpendCents }: Pick<TrendModel, 'maxVal' | 'avgSpendCents'>,
  innerH: number,
  format: (cents: number) => string,
): [TrendRule, TrendRule] {
  const highY = yAt(high.spendCents, maxVal, innerH)
  const lowY = yAt(low.spendCents, maxVal, innerH)
  const zeroY = yAt(0, maxVal, innerH)
  const overZero = zeroY - AXIS_LABEL_HEIGHT
  const push = Math.max(0, (AXIS_LABEL_HEIGHT - (lowY - highY)) / 2)
  const lowLabelY = format(low.spendCents) === format(0) ? zeroY : Math.min(lowY + push, overZero)
  const highLabelY = Math.min(highY - push, lowLabelY - AXIS_LABEL_HEIGHT)
  const readsAsAverage = Math.abs(lowLabelY - yAt(avgSpendCents, maxVal, innerH)) < Math.abs(lowLabelY - lowY)
  const lowFits = lowLabelY === zeroY || (highY - highLabelY <= AXIS_LABEL_HEIGHT / 2 && !readsAsAverage)
  return [
    { which: 'high', cents: high.spendCents, y: highY, labelY: lowFits ? highLabelY : Math.min(highY, overZero) },
    { which: 'low', cents: low.spendCents, y: lowY, labelY: lowFits ? lowLabelY : null },
  ]
}

/** The gridlines whose own amount gives way, because one of the rules' figures stands where it would. */
export function coveredTicks(
  ticks: readonly number[],
  rules: readonly TrendRule[],
  maxVal: number,
  innerH: number,
): Set<number> {
  return new Set(
    ticks.filter((t) =>
      rules.some((r) => r.labelY != null && Math.abs(r.labelY - yAt(t, maxVal, innerH)) < AXIS_LABEL_HEIGHT),
    ),
  )
}

/** The chart's spoken name. The rules are drawn, not read out, so it states both figures with their months. */
function spokenName(
  extremes: TrendExtremes | null,
  format: (cents: number) => string,
): string {
  const name = 'Spending bars and income line by month'
  if (!extremes) return name
  const said = ({ spendCents, month }: TrendPoint) => `${format(spendCents)} in ${monthLabel(month)}`
  const lowest = extremes.ofFinished ? 'and, of the finished months, lowest at' : 'and lowest at'
  return `${name}. Spending was highest at ${said(extremes.high)} ${lowest} ${said(extremes.low)}.`
}

/** The rules' entry in the legend. It qualifies the low as the spoken name does, in words short enough to add no line. */
function legendEntry(extremes: TrendExtremes | null): string | null {
  if (!extremes) return null
  return extremes.ofFinished ? 'High, low (finished)' : 'High and low spend'
}

/** What marking the highest and the lowest month adds: the rules, the axis amounts they replace, and what they are called. */
export function trendMarks(
  model: TrendModel,
  openMonth: string,
  format: MoneyFormat,
) {
  const { points, ticks, maxVal } = model
  const short = (cents: number) => formatCentsCompact(cents, format)
  const { h: innerH } = innerSize()
  const extremes = trendExtremes(points, openMonth, short)
  const rules = extremes ? trendRules(extremes, model, innerH, short) : []
  return {
    rules,
    covered: coveredTicks(ticks, rules, maxVal, innerH),
    name: spokenName(extremes, short),
    legend: legendEntry(extremes),
  }
}
