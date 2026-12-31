import { useMemo, useRef } from 'react'
import { useAssumedInflation } from '#src/ui/hooks/assumedInflationContext.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { useGoalsNarrow } from '../useGoalsNarrow'
import { useActiveIndex } from './heroSheet/useActiveIndex'
import { useListReadable } from './useListReadable'
import { usePhone } from './sheetOrientation'
import { useYearList } from './yearList/useYearList'
import { useHeroSheet } from './heroSheet/useHeroSheet'
import { chartMoneyLabel } from '../planMoneyLabel'
import { formatMoneyShort } from '../chartTheme'
import { openLineKey } from '../hiddenLines'
import { scenarioInk } from '../scenarioInk'
import { openLineName } from './heroSeries'
import { chipsCaption, lineChips } from './chipRows'
import { axisYearName } from './heroLegendState'
import { readoutSentence } from './heroSheet/heroReadout'
import { useHeroReadings } from './heroReadings'
import { chartHint, variantProps } from './netWorthChartProps'
import { heroTitleWords, hiddenTitleWords, titleReading, type TitleWords } from './heroTitle'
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
  const { nominalMode, projectionRate, scenarios, hiddenIds, legendStore, draft, openKey } = env
  const open = useMemo(
    () => ({ key: openKey, name: openLineName(draft), color: scenarioInk(draft.color) }),
    [openKey, draft],
  )
  return useHeroReadings({
    lines: placed.lines,
    points: placed.full.points,
    displaySeries: drawn.displaySeries,
    names: placed.full.names,
    years: drawn.years,
    inflationRate: projectionRate,
    nominalMode,
    scenarios,
    draft,
    hiddenIds,
    calendarOrigin: placed.calendarOrigin,
    activeIndex,
    legendStore,
    fromToday: drawn.fromTodayRow,
    open,
  })
}

/**
 * What a screen reader is told of the year pointed at on a phone: every line's figure as the card has it, whole names
 * included, in the words the full-screen chart uses. The card says the same, but nothing announces a card. Null where
 * the chart has no such announcement (a wide screen, where it never had one), and empty while no year is pointed at.
 */
function phoneSentence(
  env: ChartEnv,
  readings: ReturnType<typeof useReadings>,
): string | null {
  if (!env.isHero || !env.narrow) return null
  const { activeYear, legendWithFromToday, breakdowns, calendar } = readings
  // With every line hidden there is nothing to say of a year.
  const silent = activeYear === null || legendWithFromToday.every((row) => row.hidden)
  const year = silent ? null : axisYearName(activeYear, calendar?.origin ?? null)
  return readoutSentence(year, legendWithFromToday, breakdowns.length > 0, (cents) =>
    formatMoneyShort(cents, env.format),
  )
}

/** The open scenario's name as it is typed; null for a draft with none behind it. */
function openName(env: ChartEnv): string | null {
  const open = env.activeId === null ? undefined : env.scenarios.find((s) => s.id === env.activeId)
  return open ? env.draft.name.trim() || open.name : null
}

/**
 * What a phone's chips and its list of a year call the line being edited. With edits its saved line is beside it, so this
 * one says which it is, as the card does.
 */
function chipName(env: ChartEnv): string {
  const name = openName(env)
  if (name === null) return 'Unsaved draft'
  return env.dirty ? `${name} (editing)` : name
}

/**
 * The hero's title: what the line being edited comes to, named as its chip names it, or that it is hidden. Null on a
 * small chart.
 */
function heroTitle(
  env: ChartEnv,
  readings: Pick<ReturnType<typeof useHeroReadings>, 'sheetReading' | 'chipRestIndex'>,
): TitleWords | null {
  if (!env.isHero) return null
  const name = openName(env)
  const others = env.scenarios.filter((s) => s.id !== env.activeId).map((s) => s.name)
  if (env.openHidden) return hiddenTitleWords(name, others)
  const reading = titleReading(readings.sheetReading, name, readings.chipRestIndex)
  return reading ? heroTitleWords(reading, (cents) => formatMoneyShort(cents, env.format), others) : null
}

/** The chips above a phone's chart, at the year its title reads; null where the chips are not the chart's own. */
function usePhoneChips(
  env: ChartEnv,
  { sheetReading, chipRestIndex }: Pick<ReturnType<typeof useHeroReadings>, 'sheetReading' | 'chipRestIndex'>,
  { fromTodayRow, years }: Pick<Drawn, 'fromTodayRow' | 'years'>,
) {
  const on = env.isHero && env.narrow
  const said = chipName(env)
  return useMemo(() => {
    if (!on) return null
    const chips = lineChips(sheetReading, chipRestIndex, fromTodayRow, said)
    return { chips, caption: chipsCaption(chips, years[chipRestIndex] ?? 0, sheetReading.calendarOrigin) }
  }, [on, sheetReading, chipRestIndex, fromTodayRow, said, years])
}

/** The full-screen chart's model and the sheet itself. */
function useSheet(
  env: ChartEnv,
  placed: Placed,
  sheetChart: ReturnType<typeof useSheetChart>,
  sheetReading: ReturnType<typeof useHeroReadings>['sheetReading'],
  { fromTodayRow: fromToday }: Pick<Drawn, 'fromTodayRow'>,
  lastIndex: ReturnType<typeof useActiveIndex>['lastIndex'],
) {
  const { nominalMode, onToggleVisible, displaySwitch, format, isHero } = env
  const { axis, heroWindows, heroWindow, setHeroWindow } = placed
  const sheetLegend = useMemo(
    () => ({ ...sheetReading, fromToday, nominalMode, onToggleVisible }),
    [sheetReading, fromToday, nominalMode, onToggleVisible],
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
  const touchPhone = usePhone()
  const isHero = input.variant === 'hero'
  const phone = isHero && narrow && touchPhone
  const { previewing, projectionRate } = projectionAtPreview(input.nominalMode, input.viewInflation, assumedInflation)
  const openKey = openLineKey(input.activeId, input.dirty)
  const openHidden = input.hiddenIds?.has(openKey) ?? false
  return { ...input, format, assumedInflation, narrow, isHero, phone, previewing, projectionRate, openKey, openHidden }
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
  const lifeEventMarkers = useLifeEventMarkers(isHero && !env.openHidden, draft, placed.windowYears, placed.draftOffset)
  // The list under the chart, which the docked card stands in for only while it cannot be read whole, or a phone's row,
  // which it never covers.
  const listRef = useRef<HTMLDivElement>(null)
  // Decided again whenever the rows change: the year pressed, or what the list holds.
  const listSight = useListReadable(listRef, isHero && narrow && activeIndex !== null, readings.legendWithFromToday)
  // With every line hidden the card would hold a year and nothing else.
  const allHidden = readings.legendWithFromToday.every((row) => row.hidden)
  const heroVariantProps = variantProps(
    isHero,
    narrow,
    drawn.markerYears,
    lifeEventMarkers,
    onActiveIndexChange,
    allHidden ? 'whole' : listSight,
  )
  const sheetChart = useSheetChart(marks, drawn, {
    lifeEventMarkers,
    todayIndex,
    windowYears: placed.windowYears,
    tooltip: readings.tooltip,
  })
  const sheet = useSheet(env, placed, sheetChart, readings.sheetReading, drawn, lastIndex)
  const hint = chartHint(isHero, narrow, env.phone, sheet.money, draft.expectedRealReturn)
  const announcement = phoneSentence(env, readings)
  const title = heroTitle(env, readings)
  const chips = usePhoneChips(env, readings, drawn)
  const yearList = useYearList(env, placed, readings, activeIndex, chipName(env), sheet.money)
  return {
    chips,
    yearList,
    title,
    env,
    listRef,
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
  }
}

export type NetWorthChartModel = ReturnType<typeof useNetWorthChart>
