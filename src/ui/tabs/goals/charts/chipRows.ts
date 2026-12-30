import { axisYearName, legendRows, withFromToday, type FromTodayRow, type LegendInput } from './heroLegendState'
import { lineKeyOf } from '#src/ui/charts/lineKeyOf.ts'
import type { ScenarioLegendItem } from './ScenarioSeriesLegend'

/** One line of the phone's chart, as the chip above it says it. */
export interface LineChip {
  /** What hiding the line is keyed on. */
  key: number
  name: string
  color: string
  dashed: boolean
  dotted: boolean
  hidden: boolean
  /** Its figure in the year the chips share, or on its own last day; null for a hidden line only. */
  valueCents: number | null
  /** "ended 2046" or "ends 2060": the figure is its own last one, since it has none in the year the chips share. */
  ownEnd: string | null
}

type Figure = Pick<LineChip, 'valueCents' | 'ownEnd'>

const NO_FIGURE: Figure = { valueCents: null, ownEnd: null }

/** The plan from today's own end, for a year it has not started by or has gone past. */
function fromTodayEnd(
  fromToday: FromTodayRow | null,
  readYear: number,
): Figure {
  if (!fromToday) return NO_FIGURE
  const started = (fromToday.line?.points?.[0]?.xIndex ?? Infinity) <= readYear
  return { valueCents: fromToday.end.valueCents, ownEnd: `${started ? 'ended' : 'ends'} ${fromToday.end.year}` }
}

/** A scenario's own last figure and when that is, for a year it has not started by or has gone past. */
function scenarioEnd(
  scenarioId: number | null,
  { lines, readings }: LegendInput,
  readYear: number,
): Figure {
  const index = lines.findIndex((line) => line.scenarioId === scenarioId)
  const line = lines[index]
  const last = readings[index]?.last
  if (!line || last === undefined) return NO_FIGURE
  const end = line.endsIn ?? `year ${line.params.horizonYears}`
  return { valueCents: last, ownEnd: `${readYear < line.offsetYears ? 'ends' : 'ended'} ${end}` }
}

/** The row's figure, or its line's own end where the row has none for the year read. */
function figureOf(
  row: ScenarioLegendItem,
  input: LegendInput,
  readYear: number,
  fromToday: FromTodayRow | null,
): Figure {
  if (row.hidden) return NO_FIGURE
  if (row.valueCents !== null)
    return { valueCents: row.valueCents, ownEnd: row.endedIn ? `ended ${row.endedIn}` : null }
  return row.dotted ? fromTodayEnd(fromToday, readYear) : scenarioEnd(row.scenarioId ?? null, input, readYear)
}

/**
 * A chip for every line, hidden ones too, from the rows of the list under the chart read at the year the title and a
 * wide screen's chips rest on, so the three cannot disagree. Where the list has nothing to give for a line in that year
 * the chip gives the line's own end, as the title does for the plan. `openName` is the plan being edited as the title
 * names it.
 */
export function lineChips(
  input: LegendInput,
  restIndex: number,
  fromToday: FromTodayRow | null,
  openName: string,
): LineChip[] {
  const readYear = input.years[restIndex] ?? 0
  return withFromToday(legendRows(input, restIndex), fromToday, readYear).flatMap((row) => {
    const key = lineKeyOf(row)
    if (key === undefined) return []
    return [
      {
        key,
        name: key === input.open.key ? openName : row.label,
        color: row.color,
        dashed: row.dashed === true,
        dotted: row.dotted === true,
        hidden: row.hidden === true,
        ...figureOf(row, input, readYear, fromToday),
      },
    ]
  })
}

/** The line above the chips: the year their figures share, and what a tap on one does. */
export function chipsCaption(
  chips: readonly LineChip[],
  year: number,
  calendarOrigin: string | null,
): string {
  if (chips.every((chip) => chip.hidden)) return 'Every line is hidden. Tap one to show it.'
  const name = axisYearName(year, calendarOrigin)
  return `${calendarOrigin ? `In ${name}` : name}. Tap a line to hide or show it.`
}
