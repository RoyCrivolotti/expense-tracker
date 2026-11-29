import { useCallback, useMemo, useState } from 'react'
import type { WealthAccount, WealthCheckin } from '#src/types.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { LinearChart, type ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import type { ScatterPoint } from '#src/ui/charts/linearScale.ts'
import { ChartLegend } from '#src/ui/charts/ChartLegend.tsx'
import type { TooltipLine } from '#src/ui/charts/ChartTooltip.tsx'
import {
  checkinAssetsCents,
  checkinInvestedCents,
  checkinNetWorthCents,
  hasDebtEntries,
  shortDateLabel,
  currencyWord,
} from '#src/engine/index.ts'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { formatMoneyAxis, formatMoneyShort } from '../chartTheme'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { useGoalsNarrow } from '../useGoalsNarrow'
import { nearestScatter, readingLabel } from './checkinChartUtils'
import { HISTORY_WINDOWS, defaultHistoryWindow, historyAxis, xIndexFor, type HistoryWindowKey } from './historyWindow'
import goalStyles from '../goals.module.css'
import progressStyles from '../progress.module.css'

interface Props {
  checkins: WealthCheckin[]
  accounts: WealthAccount[]
}

const NET_WORTH_COLOR = '#6366f1'
/** The same green as Actual on the plan chart: both are the invested balance from check-ins. */
const INVESTED_COLOR = '#10b981'
/** Everything owned, debts left out. Only drawn once a debt is logged, when it differs from net worth. */
const ASSETS_COLOR = '#f59e0b'

/** The net worth reading nearest each axis step, in x. */
function nearestByStep(
  points: ScatterPoint[],
  steps: number,
): number[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    let best = points[0]
    for (const p of points) {
      if (best === undefined || Math.abs(p.xIndex - i) < Math.abs(best.xIndex - i)) best = p
    }
    return best?.value ?? 0
  })
}

interface HistoryModel {
  carrier: number[]
  netWorth: ScatterPoint[]
  invested: ScatterPoint[]
  assets: ScatterPoint[]
}

/** The drawn series and their legend; the assets line joins only once a debt is logged. */
function chartParts(model: HistoryModel) {
  const withDebt = model.assets.length > 0
  const series: ChartSeries[] = [
    { id: 'calendar', color: 'transparent', values: model.carrier },
    { id: 'net-worth', color: NET_WORTH_COLOR, values: [], kind: 'scatter', points: model.netWorth, connect: true },
    ...(withDebt
      ? [
          {
            id: 'assets',
            color: ASSETS_COLOR,
            values: [],
            kind: 'scatter' as const,
            points: model.assets,
            connect: true,
          },
        ]
      : []),
    { id: 'invested', color: INVESTED_COLOR, values: [], kind: 'scatter', points: model.invested, connect: true },
  ]
  const legend = [
    { label: 'Net worth', color: NET_WORTH_COLOR },
    ...(withDebt ? [{ label: 'Assets', color: ASSETS_COLOR }] : []),
    { label: 'Invested', color: INVESTED_COLOR },
  ]
  const ariaLabel = withDebt
    ? 'Net worth, assets and invested balance by check-in'
    : 'Net worth and invested balance by check-in'
  return { series, legend, ariaLabel }
}

export function NetWorthHistoryChart({ checkins, accounts }: Props) {
  const format = useMoneyFormat()
  const narrow = useGoalsNarrow()
  const today = todayIso()
  const sorted = useMemo(() => [...checkins].sort((a, b) => a.checkinDate.localeCompare(b.checkinDate)), [checkins])
  const earliest = sorted[0]?.checkinDate ?? null
  const [chosen, setChosen] = useState<HistoryWindowKey | null>(null)
  const window = chosen ?? defaultHistoryWindow(earliest, today)

  const model = useMemo(() => {
    // Five month labels run into each other on a phone; three fit.
    const axis = historyAxis(window, earliest, today, narrow ? 3 : 5)
    const placed = sorted
      .map((c) => ({ x: xIndexFor(c.checkinDate, today, axis), c, label: shortDateLabel(c.checkinDate) }))
      .filter(({ x }) => x >= 0 && x <= axis.steps)
    const netWorth = placed.map(({ x, c, label }) => ({ xIndex: x, value: checkinNetWorthCents(c, accounts), label }))
    const invested = placed.map(({ x, c, label }) => ({ xIndex: x, value: checkinInvestedCents(c, accounts), label }))
    // With a mortgage logged, net worth drops by the loan the month the house is bought while
    // what is owned does not; the two lines apart is the honest picture. Without any debt they
    // would sit on top of each other, so the second stays away.
    const assets = hasDebtEntries(sorted, accounts)
      ? placed.map(({ x, c, label }) => ({ xIndex: x, value: checkinAssetsCents(c, accounts), label }))
      : []
    // The chart lays its x axis out from a line series, so an unseen one carries the calendar.
    // It holds the nearest net worth at each step, which keeps the fitted y axis unchanged.
    const carrier = nearestByStep(netWorth, axis.steps)
    const shown = [...netWorth, ...invested, ...assets].map((p) => p.value)
    const tickStep = shown.length > 0 ? (Math.max(...shown) - Math.min(...shown)) / 5 : 0
    return { axis, netWorth, invested, assets, carrier, tickStep }
  }, [window, earliest, today, sorted, accounts, narrow])

  const tooltip = useCallback(
    (i: number): { title: string; lines: TooltipLine[] } => {
      const lines: TooltipLine[] = []
      const named: [string, ScatterPoint[], string][] = [
        ['Net worth', model.netWorth, NET_WORTH_COLOR],
        ['Assets', model.assets, ASSETS_COLOR],
        ['Invested', model.invested, INVESTED_COLOR],
      ]
      // A step with no reading of its own names the nearest one by its date, rather than
      // going blank as if nothing had been logged.
      for (const [label, points, color] of named) {
        const reading = nearestScatter(points, i)
        if (reading !== null) {
          lines.push({ label: readingLabel(label, reading.on), value: formatMoneyShort(reading.value, format), color })
        }
      }
      return { title: model.axis.titles[i] ?? String(i), lines }
    },
    [model, format],
  )

  if (sorted.length === 0) return null
  if (sorted.length < 2) {
    return (
      <Card>
        <h3 className={goalStyles.sectionTitle}>Net worth over time</h3>
        <p className={progressStyles.emptyHint}>Log a second check-in to see how it has moved.</p>
      </Card>
    )
  }

  const windowLabel = HISTORY_WINDOWS.find((o) => o.value === window)?.label ?? ''
  const { series, legend, ariaLabel } = chartParts(model)

  return (
    <Card>
      <div className={progressStyles.chartHeaderRow}>
        <h3 className={goalStyles.sectionTitle}>Net worth over time</h3>
        <SegmentedControl
          options={HISTORY_WINDOWS.map((o) => ({ value: o.value, label: o.label }))}
          value={window}
          onChange={setChosen}
          ariaLabel="History window"
          layout="compact"
        />
      </div>
      <p className={goalStyles.chartHint}>Balances as logged, in {currencyWord(format)} on your account on each day.</p>
      {model.netWorth.length === 0 ? (
        // A window chosen by hand can miss every check-in; the carrier would then draw a
        // flat line at zero, which reads as a balance of nothing.
        <p className={progressStyles.emptyHint}>No check-in in the last {windowLabel}. Widen the window to see them.</p>
      ) : (
        <>
          <LinearChart
            height={narrow ? 180 : 220}
            series={series}
            xLabels={model.axis.labels}
            refLines={[]}
            markerYears={[]}
            fitDomain
            formatValue={(c) => formatMoneyAxis(c, format, model.tickStep)}
            ariaLabel={ariaLabel}
            tooltip={tooltip}
          />
          <ChartLegend items={legend} />
        </>
      )}
    </Card>
  )
}
