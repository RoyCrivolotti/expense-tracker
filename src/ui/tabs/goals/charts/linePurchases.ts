import { purchaseYearBreakdown } from '#src/engine/index.ts'
import { yearLabel } from '../yearLabel'
import type { ScenarioLine } from './heroLegendState'
import type { ScenarioLegendBreakdown } from './purchaseBreakdown'

/**
 * The purchase year of a line that is pointed at: the year itself for a line on the axis' places; for
 * one that starts part-way through a year, its purchase anniversary when that falls nearest the year
 * pointed at, since its own years never land on the axis' whole ones.
 */
function ownYearAt(
  line: ScenarioLine,
  year: number,
  ownYear: number | null | undefined,
): number | null {
  if (line.offsetYears === 0) return year
  return ownYear != null && Math.round(line.offsetYears + ownYear) === year ? ownYear : null
}

/**
 * The purchase year of a line that is in a year of the axis. On a calendar a year is read on the day of the axis' start,
 * so a purchase in October can be nearest the reading of the year after: it is in the year it is made in as well.
 */
function purchaseYearAt(
  line: ScenarioLine,
  year: number,
  calendarOrigin: string | null,
): number | null {
  const { housePurchaseYear } = line.params
  const made =
    calendarOrigin !== null && line.bought !== null && String(line.bought.year) === yearLabel(year, calendarOrigin)
  return made ? housePurchaseYear : ownYearAt(line, year, housePurchaseYear)
}

/** What buying a home does to each line that buys in a year of the axis; on a calendar each says its month. */
export function purchasesAt(
  lines: readonly ScenarioLine[],
  year: number,
  /** The axis' first day where it is a calendar; null where it counts plan years. */
  calendarOrigin: string | null,
): ScenarioLegendBreakdown[] {
  return lines.flatMap((line) => {
    const own = purchaseYearAt(line, year, calendarOrigin)
    const breakdown = own === null ? null : purchaseYearBreakdown(line.params, own)
    if (!breakdown) return []
    return [
      {
        id: line.scenarioId === null ? 'draft' : String(line.scenarioId),
        label: line.name,
        color: line.color,
        ...(line.dashed ? { dashed: true as const } : {}),
        ...(line.ownMoney ? { money: line.ownMoney } : {}),
        ...(line.bought ? { bought: line.bought.month } : {}),
        breakdown,
      },
    ]
  })
}

/** Whether a line has its purchase in one of the years drawn, a home it starts with included. */
export function buysWithin(
  lines: readonly ScenarioLine[],
  years: readonly number[],
  calendarOrigin: string | null,
): boolean {
  return lines.some(
    (line) =>
      line.params.housePurchaseYear !== null &&
      years.some((year) => purchaseYearAt(line, year, calendarOrigin) === line.params.housePurchaseYear),
  )
}

/** Whether a line starts in a year of the axis with its home already bought. */
export function ownsHomeFrom(
  lines: readonly ScenarioLine[],
  year: number,
): boolean {
  return lines.some((line) => line.params.housePurchaseYear === 0 && ownYearAt(line, year, 0) === 0)
}
