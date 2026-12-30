import { useMemo } from 'react'
import type { GoalScenario } from '#src/types.ts'
import type { YearPoint } from '#src/engine/index.ts'
import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import {
  useChartLegendState,
  withFromToday,
  type FromTodayRow,
  type LegendInput,
  type OpenLine,
  type ScenarioLine,
} from './heroLegendState'
import { usePublishHeroLegend, type HeroLegendStore } from './heroLegendStore'
import { lineReadings } from './heroSeries'
import { axisSpans, restNote, restYear } from './heroRestYear'
import { useHeroTooltip } from './heroTooltip'

interface Input {
  lines: ScenarioLine[]
  points: YearPoint[][]
  /** The lines as drawn, cut at the window and in the view's money. */
  displaySeries: ChartSeries[]
  names: string[]
  years: number[]
  inflationRate: number
  nominalMode: boolean
  scenarios: GoalScenario[]
  draft: Parameters<typeof axisSpans>[3]
  hiddenIds: ReadonlySet<number> | undefined
  /** The axis' first day where it is a calendar; null where every scenario starts on one day. */
  calendarOrigin: string | null
  activeIndex: number | null
  legendStore: HeroLegendStore | undefined
  fromToday: FromTodayRow | null
  open: OpenLine
}

/**
 * Every figure the hero chart states, read in one place: the legend's rows, the chips above the chart,
 * the tooltip and what the full-screen readout is handed. On a calendar the resting year (with nothing
 * pointed at) is the last year every scenario reaches, hidden ones included; where every scenario starts
 * on one day the chips rest on the last year a drawn line reaches and the rows show nothing, as they
 * always have.
 */
export function useHeroReadings(input: Input) {
  const {
    lines,
    points,
    displaySeries,
    names,
    years,
    inflationRate,
    nominalMode,
    scenarios,
    draft,
    hiddenIds,
    calendarOrigin,
    fromToday,
    open,
  } = input
  const readings = useMemo(
    () => lineReadings(lines, points, displaySeries, years, inflationRate, nominalMode),
    [lines, points, displaySeries, years, inflationRate, nominalMode],
  )
  const rest = useMemo(
    () => (calendarOrigin ? restYear(axisSpans(lines, scenarios, calendarOrigin, draft), years.length - 1) : null),
    [calendarOrigin, lines, scenarios, draft, years],
  )
  const calendar = useMemo(
    () => (calendarOrigin && rest ? { origin: calendarOrigin, rest } : null),
    [calendarOrigin, rest],
  )
  const legendInput: LegendInput = useMemo(
    () => ({ lines, readings, names, years, scenarios, hiddenIds, open, calendarOrigin }),
    [lines, readings, names, years, scenarios, hiddenIds, open, calendarOrigin],
  )
  // The rows under the chart show the resting year's figures where the chips above do not.
  const legendRest = input.legendStore === undefined ? (rest?.index ?? null) : null
  const legend = useChartLegendState(legendInput, input.activeIndex, legendRest)
  // With one start day the axis runs to the longest scenario, hidden ones included, so the chips rest on
  // the last year a line that is drawn reaches, not on the axis' end where a hidden line's years are empty.
  const drawnEnd = useMemo(
    () =>
      lines.length === 0
        ? years.length - 1
        : Math.min(years.length - 1, Math.max(0, ...lines.map((l) => l.params.horizonYears))),
    [lines, years],
  )
  // Where the chips rest with nothing pointed at, which the hero's title reads too.
  const chipRestIndex = rest?.index ?? drawnEnd
  usePublishHeroLegend(input.legendStore, legendInput, input.activeIndex, chipRestIndex)
  const tooltip = useHeroTooltip(legendInput, fromToday)
  const { legendItems, readYear } = legend
  const legendWithFromToday = useMemo(
    () => withFromToday(legendItems, fromToday, readYear),
    [legendItems, fromToday, readYear],
  )
  const sheetReading = useMemo(
    () => ({
      ...legendInput,
      restIndex: rest?.index ?? null,
      restNote: calendar ? restNote(calendar.rest, calendar.origin) : undefined,
    }),
    [legendInput, rest, calendar],
  )
  return { ...legend, legendWithFromToday, tooltip, calendar, sheetReading, chipRestIndex }
}
