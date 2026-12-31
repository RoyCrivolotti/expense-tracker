import { useMemo } from 'react'
import { scenarioInk } from '#src/ui/tabs/goals/scenarioInk.ts'
import { NO_HIDDEN, type FromTodayRow, type LegendInput } from '../heroLegendState'
import { axisSpans } from '../heroRestYear'
import { buildSeries, lineReadings, openLineName, scenarioLines } from '../heroSeries'
import type { ChartEnv } from '../netWorthChartTypes'
import { useWindowedSeries } from '../netWorthSeriesHooks'
import { computeChartDisplayData } from '../nominalTransform'
import { useFromTodayRow, useFromTodaySeries } from '../useFromToday'
import type { Placed } from '../useNetWorthLines'

/**
 * Every line of the chart read as if none were hidden, through the same steps as the lines drawn: the chart does not
 * work out a hidden line at all, and the list of a year gives its figure too. Only the open list runs it.
 */
export function useAllLines(
  env: ChartEnv,
  placed: Placed,
): { input: LegendInput; fromToday: FromTodayRow | null } {
  const { scenarios, draft, activeId, dirty, format, openKey, isHero, fromToday } = env
  const { projectionRate, assumedInflation, nominalMode, viewInflation } = env
  const { axis, calendarOrigin, planOffset, extentYears, windowYears } = placed
  const lines = useMemo(
    () => scenarioLines(scenarios, draft, activeId, dirty, projectionRate, axis, format),
    [scenarios, draft, activeId, dirty, projectionRate, axis, format],
  )
  const full = useMemo(
    () => buildSeries(lines, projectionRate, axisSpans(lines, scenarios, axis.origin, draft).ends),
    [lines, projectionRate, scenarios, axis.origin, draft],
  )
  const { years, series } = useWindowedSeries(full, null, NO_EXTRA, windowYears)
  const fromTodaySeries = useFromTodaySeries(isHero, fromToday, projectionRate, windowYears, extentYears, planOffset)
  const display = useMemo(
    () =>
      computeChartDisplayData(
        series,
        NO_EXTRA,
        years,
        nominalMode,
        assumedInflation,
        null,
        viewInflation,
        fromTodaySeries ? [fromTodaySeries] : [],
      ),
    [series, years, nominalMode, assumedInflation, viewInflation, fromTodaySeries],
  )
  const row = useFromTodayRow(
    fromTodaySeries !== null,
    display.displayRealPoints[0] ?? null,
    fromToday,
    projectionRate,
    nominalMode,
    planOffset,
    axis,
  )
  const input = useMemo<LegendInput>(
    () => ({
      lines,
      readings: lineReadings(lines, full.points, display.displaySeries, years, projectionRate, nominalMode),
      names: full.names,
      years,
      scenarios,
      hiddenIds: NO_HIDDEN,
      open: { key: openKey, name: openLineName(draft), color: scenarioInk(draft.color) },
      calendarOrigin,
    }),
    [lines, full, display.displaySeries, years, projectionRate, nominalMode, scenarios, openKey, draft, calendarOrigin],
  )
  return { input, fromToday: row }
}

const NO_EXTRA: never[] = []
