import { useCallback } from 'react'
import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import type { TooltipLine } from '#src/ui/charts/ChartTooltip.tsx'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import type { MoneyFormat } from '#src/engine/index.ts'
import { formatMoneyShort } from '../chartTheme'
import { axisYearName, legendRows, withFromToday, type LegendInput } from './heroLegendState'
import type { ScenarioLegendItem } from './ScenarioSeriesLegend'

/** A row of the list as the card says it: its figure, or a dash or a status where it has none, as the list does. */
function lineOf(
  row: ScenarioLegendItem,
  format: MoneyFormat,
): TooltipLine {
  const figure =
    row.valueCents != null ? formatMoneyShort(row.valueCents, format) : row.outOfRun ? (row.status ?? '-') : ''
  const status = row.valueCents == null && row.status !== undefined
  return {
    label: row.label,
    value: figure,
    color: row.color,
    tone: 'neutral',
    endedIn: row.endedIn,
    status,
    dashed: row.dashed,
    dotted: row.dotted,
  }
}

/**
 * The hero chart's card: the rows of the list under the chart at the year pointed at, in its order and with its figures,
 * the plan from today last. A hidden line is left out, as it is not drawn.
 */
export function useHeroTooltip(
  input: LegendInput,
  fromTodayLine: ChartSeries | null,
  fromTodayLabel: string,
) {
  const format = useMoneyFormat()
  return useCallback(
    (i: number): { title: string; lines: TooltipLine[] } => {
      const year = input.years[i] ?? i
      const rows = withFromToday(legendRows(input, i), fromTodayLine, fromTodayLabel, year)
      return {
        title: axisYearName(year, input.calendarOrigin),
        lines: rows.filter((row) => !row.hidden).map((row) => lineOf(row, format)),
      }
    },
    [input, format, fromTodayLine, fromTodayLabel],
  )
}
