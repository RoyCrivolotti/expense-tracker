import { useCallback, useMemo, useState } from 'react'
import { useAssumedInflation } from '#src/ui/hooks/assumedInflationContext.ts'
import type { GoalScenario, WealthAccount, WealthCheckin } from '#src/types.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { LinearChart, type ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { ChartLegend } from '#src/ui/charts/ChartLegend.tsx'
import { projectNetWorth, scenarioToParams, yearOffsetFromDate, formatPercent } from '#src/engine/index.ts'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { formatMoneyAxis } from '../chartTheme'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { planMoneyLabel } from '../planMoneyLabel'
import { drawnColor } from '../scenarioInk'
import { useGoalsNarrow } from '../useGoalsNarrow'
import { buildCheckinTooltip, realCheckinPoints } from './checkinChartUtils'
import { WINDOW_OPTIONS, defaultWindow, stepMonthsFor, windowSeries, type WindowKey } from './checkinWindow'
import goalStyles from '../goals.module.css'
import progressStyles from '../progress.module.css'

interface Props {
  checkins: WealthCheckin[]
  accounts: WealthAccount[]
  plan: GoalScenario | null
}

const ACTUAL_COLOR = '#10b981'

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

  const model = useMemo(() => {
    if (!plan || !planStartDate) return null
    const points = projectNetWorth(scenarioToParams(plan, inflationRate))
    const years = WINDOW_OPTIONS.find((o) => o.value === window)?.years ?? plan.horizonYears
    const windowYears = Math.min(years, plan.horizonYears)
    const series = windowSeries(points, planStartDate, windowYears, stepMonthsFor(windowYears))
    const scatter = realCheckinPoints(checkins, accounts, planStartDate, windowYears, series.stepYears, inflationRate)
    const todayIndex = elapsedYears >= 0 && elapsedYears <= windowYears ? elapsedYears / series.stepYears : undefined
    // Roughly one tick's worth of the fitted axis, so the labels get enough decimals.
    const shown = [...series.values, ...scatter.map((p) => p.value)]
    const tickStep = (Math.max(...shown) - Math.min(...shown)) / 5
    return { series, scatter, todayIndex, tickStep }
  }, [plan, planStartDate, window, checkins, accounts, elapsedYears, inflationRate])

  const planColor = plan ? drawnColor(plan) : undefined
  const tooltip = useCallback(
    (i: number) =>
      buildCheckinTooltip(
        i,
        model?.series.titles ?? [],
        model?.series.values ?? [],
        model?.scatter ?? [],
        format,
        planColor,
        ACTUAL_COLOR,
        model?.series.preStep,
      ),
    [model, format, planColor],
  )

  if (!plan || !planStartDate || !model) return null

  const chartSeries: ChartSeries[] = [
    {
      id: 'plan',
      color: drawnColor(plan),
      values: model.series.values,
      ...(model.series.preStep ? { preStep: model.series.preStep } : {}),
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
      />
      <ChartLegend
        items={[
          { label: 'Plan', color: drawnColor(plan) },
          { label: 'Actual', color: ACTUAL_COLOR },
        ]}
      />
    </Card>
  )
}
