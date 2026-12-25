import { useCallback, useMemo, useState } from 'react'
import { useAssumedInflation } from '#src/ui/hooks/assumedInflationContext.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { useGoalsNarrow } from '../useGoalsNarrow'
import { useActiveIndex } from './heroSheet/useActiveIndex'
import { useHeroSheet } from './heroSheet/useHeroSheet'
import { chartMoneyLabel } from '../planMoneyLabel'
import { formatMoneyShort } from '../chartTheme'
import { axisYearName } from './heroLegendState'
import { readoutSentence } from './heroSheet/heroReadout'
import { useHeroReadings } from './heroReadings'
import { chartHint, variantProps } from './netWorthChartProps'
import { heroTitleWords, titleReading, type TitleWords } from './heroTitle'
import type { ChartEnv, ChartInput } from './netWorthChartTypes'
import { projectionAtPreview, useLifeEventMarkers } from './netWorthSeriesHooks'
import { useAxisLines, useDrawnSeries, type Drawn, type Placed } from './useNetWorthLines'
import { useChartMarks, useSheetChart } from './useNetWorthMarks'

/** The figures the legend, chips and tooltip state, for the lines drawn. */
function useReadings(
  env: ChartEnv,
  placed: Placed,
  drawn: Drawn,
  activeIndex: number | null,
) {
  const { nominalMode, projectionRate, scenarios, hiddenIds, legendStore } = env
  return useHeroReadings({
    lines: placed.lines,
    points: placed.full.points,
    displaySeries: drawn.displaySeries,
    names: placed.full.names,
    years: drawn.years,
    inflationRate: projectionRate,
    nominalMode,
    scenarios,
    hiddenIds,
    calendarOrigin: placed.calendarOrigin,
    activeIndex,
    legendStore,
    // A phone's chips say where each plan ends; the year pressed is read by the list under the chart.
    chipsFollowPointer: !env.narrow,
    fromTodayLine: drawn.fromTodayLine,
    fromTodayLabel: drawn.fromTodayLabel,
  })
}

/**
 * What a screen reader is told of the year pointed at on a phone, where no tooltip shows it: what the list under the
 * chart reads, in the words the full-screen chart uses. Null where the chart has no such announcement (a wide screen,
 * where it never had one), and empty while no year is pointed at.
 */
function phoneSentence(
  env: ChartEnv,
  readings: ReturnType<typeof useReadings>,
): string | null {
  if (!env.isHero || !env.narrow) return null
  const { activeYear, legendWithFromToday, breakdowns, calendar } = readings
  const year = activeYear === null ? null : axisYearName(activeYear, calendar?.origin ?? null)
  return readoutSentence(year, legendWithFromToday, breakdowns.length > 0, (cents) =>
    formatMoneyShort(cents, env.format),
  )
}

/** The hero's title: what the line being edited comes to, named as its chip names it. Null on a small chart. */
function heroTitle(
  env: ChartEnv,
  readings: Pick<ReturnType<typeof useHeroReadings>, 'sheetReading' | 'chipRestIndex'>,
): TitleWords | null {
  if (!env.isHero) return null
  const open = env.activeId === null ? undefined : env.scenarios.find((s) => s.id === env.activeId)
  const name = open ? env.draft.name.trim() || open.name : null
  const reading = titleReading(readings.sheetReading, name, readings.chipRestIndex)
  const others = env.scenarios.filter((s) => s.id !== env.activeId).map((s) => s.name)
  return reading ? heroTitleWords(reading, (cents) => formatMoneyShort(cents, env.format), others) : null
}

/** The full-screen chart's model and the sheet itself. */
function useSheet(
  env: ChartEnv,
  placed: Placed,
  sheetChart: ReturnType<typeof useSheetChart>,
  sheetReading: ReturnType<typeof useHeroReadings>['sheetReading'],
  fromToday: Pick<Drawn, 'fromTodayLine' | 'fromTodayLabel'>,
  lastIndex: ReturnType<typeof useActiveIndex>['lastIndex'],
) {
  const { nominalMode, onToggleVisible, displaySwitch, format, isHero } = env
  const { fromTodayLine, fromTodayLabel } = fromToday
  const { axis, heroWindows, heroWindow, setHeroWindow } = placed
  const sheetLegend = useMemo(
    () => ({ ...sheetReading, fromTodayLine, fromTodayLabel, nominalMode, onToggleVisible }),
    [sheetReading, fromTodayLine, fromTodayLabel, nominalMode, onToggleVisible],
  )
  const money = chartMoneyLabel(axis.origin, nominalMode, format)
  const { onOpen: onOpenSheet, sheet } = useHeroSheet(
    {
      chart: sheetChart,
      legend: sheetLegend,
      displaySwitch,
      money,
      windows: heroWindows,
      windowValue: heroWindow,
      onWindowChange: setHeroWindow,
    },
    isHero,
    lastIndex,
  )
  return { money, onOpenSheet, sheet }
}

/** The card's environment: the props with their defaults, and what the card is drawn in. */
function useChartEnv(input: ChartInput): ChartEnv {
  const format = useMoneyFormat()
  const assumedInflation = useAssumedInflation()
  const narrow = useGoalsNarrow()
  const isHero = input.variant === 'hero'
  const { previewing, projectionRate } = projectionAtPreview(input.nominalMode, input.viewInflation, assumedInflation)
  return { ...input, format, assumedInflation, narrow, isHero, previewing, projectionRate }
}

/** Everything the net worth chart card draws, worked out in the order the card has always worked it out. */
export function useNetWorthChart(input: ChartInput) {
  const env = useChartEnv(input)
  const { isHero, narrow, draft, todayIndex } = env
  const { activeIndex, onActiveIndexChange, lastIndex } = useActiveIndex()
  const placed = useAxisLines(env)
  const drawn = useDrawnSeries(env, placed)
  const marks = useChartMarks(env, placed, drawn)
  const readings = useReadings(env, placed, drawn, activeIndex)
  const lifeEventMarkers = useLifeEventMarkers(isHero, draft, placed.windowYears, placed.draftOffset)
  const [clearKey, setClearKey] = useState(0)
  const onClearYear = useCallback(() => setClearKey((key) => key + 1), [])
  const heroVariantProps = variantProps(
    isHero,
    narrow,
    drawn.markerYears,
    lifeEventMarkers,
    onActiveIndexChange,
    clearKey,
  )
  const sheetChart = useSheetChart(marks, drawn, {
    lifeEventMarkers,
    todayIndex,
    windowYears: placed.windowYears,
    tooltip: readings.tooltip,
  })
  const sheet = useSheet(env, placed, sheetChart, readings.sheetReading, drawn, lastIndex)
  const hint = chartHint(isHero, narrow, sheet.money, draft.expectedRealReturn)
  const announcement = phoneSentence(env, readings)
  const title = heroTitle(env, readings)
  return {
    title,
    env,
    activeIndex,
    placed,
    drawn,
    marks,
    readings,
    lifeEventMarkers,
    heroVariantProps,
    sheet,
    hint,
    announcement,
    onClearYear,
  }
}

export type NetWorthChartModel = ReturnType<typeof useNetWorthChart>
