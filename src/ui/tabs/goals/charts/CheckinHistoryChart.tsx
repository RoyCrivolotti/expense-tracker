import { useCallback, useMemo, useState } from 'react'
import { useAssumedInflation } from '#src/ui/hooks/assumedInflationContext.ts'
import type { GoalScenario, WealthAccount, WealthCheckin } from '#src/types.ts'
import type { MoneyFormat } from '#src/engine/money.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { LinearChart, type ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { ChartLegend } from '#src/ui/charts/ChartLegend.tsx'
import { planLineOf, projectNetWorth, scenarioToParams, yearOffsetFromDate, formatPercent } from '#src/engine/index.ts'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { formatMoneyAxis } from '../chartTheme'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { planMoneyLabel } from '../planMoneyLabel'
import { useGoalsNarrow } from '../useGoalsNarrow'
import { buildCheckinTooltip, placeOfStop, planStops, readingTooltip, realCheckinReadings } from './checkinChartUtils'
import {
  WINDOW_OPTIONS,
  defaultWindow,
  maxMonthLabels,
  stepMonthsFor,
  windowSeries,
  type WindowKey,
} from './checkinWindow'
import goalStyles from '../goals.module.css'
import progressStyles from '../progress.module.css'

interface Props {
  checkins: WealthCheckin[]
  accounts: WealthAccount[]
  plan: GoalScenario | null
}

const ACTUAL_COLOR = '#10b981'

/** The plan resampled onto the window, the check-ins on it, and where the tooltip stops. */
function planVsActual(
  plan: GoalScenario,
  planStartDate: string,
  window: WindowKey,
  checkins: WealthCheckin[],
  accounts: WealthAccount[],
  elapsedYears: number,
  inflationRate: number,
  maxLabels: number,
) {
  const points = projectNetWorth(scenarioToParams(plan, inflationRate))
  const years = WINDOW_OPTIONS.find((o) => o.value === window)?.years ?? plan.horizonYears
  const windowYears = Math.min(years, plan.horizonYears)
  const series = windowSeries(points, planStartDate, windowYears, stepMonthsFor(windowYears), maxLabels)
  const readings = realCheckinReadings(checkins, accounts, planStartDate, windowYears, series.stepYears, inflationRate)
  const scatter = readings.map(({ xIndex, value, label }) => ({ xIndex, value, label }))
  const stops = planStops(series.values.length, readings)
  const todayIndex = elapsedYears >= 0 && elapsedYears <= windowYears ? elapsedYears / series.stepYears : undefined
  // Roughly one tick's worth of the fitted axis, so the labels get enough decimals.
  const shown = [...series.values, ...scatter.map((p) => p.value)]
  const tickStep = (Math.max(...shown) - Math.min(...shown)) / 5
  return { series, scatter, stops, places: stops.map(placeOfStop), line: planLineOf(points), todayIndex, tickStep }
}

/** The tooltip at stop `i`: a step of the axis as before, or a check-in on its own day (`planStops`). */
function stopTooltip(
  model: ReturnType<typeof planVsActual>,
  i: number,
  format: MoneyFormat,
  planColor: string | undefined,
) {
  const stop = model.stops[i]
  if (stop?.kind === 'reading') return readingTooltip(stop.reading, model.line, format, planColor, ACTUAL_COLOR)
  return buildCheckinTooltip(
    stop?.index ?? i,
    model.series.titles,
    model.series.values,
    model.scatter,
    format,
    planColor,
    ACTUAL_COLOR,
    model.series.preStep,
  )
}

export function CheckinHistoryChart({ checkins, accounts, plan }: Props) {
  const format = useMoneyFormat()
  const inflationRate = useAssumedInflation()
  const narrow = useGoalsNarrow()
  const planStartDate = plan?.planStartDate ?? null
  const elapsedYears = useMemo(
    () => (planStartDate ? (yearOffsetFromDate(planStartDate, todayIso()) ?? 0) : 0),
    [planStartDate],
  )
  const [chosen, setChosen] = useState<WindowKey | null>(null)
  const window = chosen ?? defaultWindow(elapsedYears)

  const model = useMemo(
    () =>
      plan && planStartDate
        ? planVsActual(
            plan,
            planStartDate,
            window,
            checkins,
            accounts,
            elapsedYears,
            inflationRate,
            maxMonthLabels(narrow),
          )
        : null,
    [plan, planStartDate, window, checkins, accounts, elapsedYears, inflationRate, narrow],
  )

  const planColor = plan?.color
  const tooltip = useCallback(
    (i: number) => (model ? stopTooltip(model, i, format, planColor) : { title: '', lines: [] }),
    [model, format, planColor],
  )

  if (!plan || !planStartDate || !model) return null

  const chartSeries: ChartSeries[] = [
    {
      id: 'plan',
      color: plan.color,
      values: model.series.values,
      ...(model.series.preStep ? { preStep: model.series.preStep } : {}),
      // Placed on the axis' own places, so its dot is drawn on the line at a check-in between two of them.
      xs: model.series.values.map((_, i) => i),
      dashed: false,
    },
    {
      id: 'actuals',
      color: ACTUAL_COLOR,
      values: [],
      kind: 'scatter',
      points: model.scatter,
      // Joined, so the check-ins read as how the portfolio moved, not as stray dots.
      connect: true,
    },
  ]

  return (
    <Card>
      <div className={progressStyles.chartHeaderRow}>
        <h3 className={goalStyles.sectionTitle}>Actual vs plan</h3>
        <SegmentedControl
          options={WINDOW_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          value={window}
          onChange={setChosen}
          ariaLabel="Time window"
          layout="compact"
        />
      </div>
      <p className={goalStyles.chartHint}>
        In {planMoneyLabel(planStartDate, format)}: each check-in is brought back at{' '}
        {formatPercent(inflationRate, format)} a year to sit against the plan.
      </p>
      <LinearChart
        height={narrow ? 180 : 220}
        series={chartSeries}
        xLabels={model.series.labels}
        refLines={[]}
        markerYears={[]}
        fitDomain
        {...(model.todayIndex !== undefined ? { todayIndex: model.todayIndex } : {})}
        formatValue={(c) => formatMoneyAxis(c, format, model.tickStep)}
        ariaLabel="Actual wealth vs plan projection"
        tooltip={tooltip}
        stops={model.places}
      />
      <ChartLegend
        items={[
          { label: 'Plan', color: plan.color },
          { label: 'Actual', color: ACTUAL_COLOR },
        ]}
      />
    </Card>
  )
}
