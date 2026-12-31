import { purchaseYearBreakdown, type PurchaseYearBreakdown } from '#src/engine/index.ts'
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

function breakdownAt(
  line: ScenarioLine,
  year: number,
  calendarYear: string | null,
): PurchaseYearBreakdown | null {
  const { housePurchaseYear } = line.params
  const named = line.bought !== null && String(line.bought.year) === calendarYear
  const own = named ? housePurchaseYear : ownYearAt(line, year, housePurchaseYear)
  return own === null ? null : purchaseYearBreakdown(line.params, own)
}

/**
 * What buying a home does to each line that buys in a year of the axis. On a calendar a year is read on the day of the
 * axis' start, so a purchase in October can be nearest the reading of the year after: each says its month. With
 * `calendarYear`, for a list headed with that year, one that is made in it is there too.
 */
export function purchasesAt(
  lines: readonly ScenarioLine[],
  year: number,
  calendarYear: string | null = null,
): ScenarioLegendBreakdown[] {
  return lines.flatMap((line) => {
    const breakdown = breakdownAt(line, year, calendarYear)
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

/** Whether a line starts in a year of the axis with its home already bought. */
export function ownsHomeFrom(
  lines: readonly ScenarioLine[],
  year: number,
): boolean {
  return lines.some((line) => line.params.housePurchaseYear === 0 && ownYearAt(line, year, 0) === 0)
}
