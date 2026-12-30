import { useCallback, useMemo, useState } from 'react'
import type { WealthAccount, WealthCheckin } from '#src/types.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { SegmentedControl } from '#src/ui/components/SegmentedControl.tsx'
import { LinearChart, type ChartExtremeMarks, type ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { EXTREME_LABEL_ROOM, extremesOf } from '#src/ui/charts/extremes.ts'
import { PAD } from '#src/ui/charts/linearChartGeometry.ts'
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
import type { MoneyFormat } from '#src/engine/money.ts'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { formatMoneyAxis, formatMoneyShort } from '../chartTheme'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { useGoalsNarrow } from '../useGoalsNarrow'
import { maxMonthLabels } from './checkinWindow'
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

/**
 * The chart's spoken name. The highest and the lowest net worth in view are named on the drawing, which a screen
 * reader is not given, so the name states them with their days.
 */
function spokenName(
  withDebt: boolean,
  marks: ChartExtremeMarks | undefined,
): string {
  const lines = withDebt
    ? 'Net worth, assets and invested balance by check-in'
    : 'Net worth and invested balance by check-in'
  if (!marks) return lines
  const { high, low, format } = marks
  return `${lines}. Net worth was highest at ${format(high.value)} on ${high.label} and lowest at ${format(low.value)} on ${low.label}.`
}

/** The drawn series and their legend; the assets line joins only once a debt is logged. */
function chartParts(
  model: HistoryModel,
  marks: ChartExtremeMarks | undefined,
) {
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
  return { series, legend, ariaLabel: spokenName(withDebt, marks) }
}

/** The highest and the lowest net worth of what is in view: a window that leaves the all-time high out marks its own. */
function useNetWorthMarks(
  netWorth: ScatterPoint[],
  format: MoneyFormat,
): ChartExtremeMarks | undefined {
  return useMemo(() => {
    const short = (cents: number) => formatMoneyShort(cents, format)
    const found = extremesOf(netWorth, short)
    return found ? { ...found, color: NET_WORTH_COLOR, format: short } : undefined
  }, [netWorth, format])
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
    const axis = historyAxis(window, earliest, today, maxMonthLabels(narrow))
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
    // The tooltip stops on each check-in, on its own day: the axis' steps hold no reading of their own.
    const stops = placed.map(({ x }) => x)
    return { axis, netWorth, invested, assets, carrier, stops }
  }, [window, earliest, today, sorted, accounts, narrow])

  // Stop `i` is the `i`th check-in in view, which is the `i`th point of each line.
  const tooltip = useCallback(
    (i: number): { title: string; lines: TooltipLine[] } => {
      const named: [string, ScatterPoint[], string][] = [
        ['Net worth', model.netWorth, NET_WORTH_COLOR],
        ['Assets', model.assets, ASSETS_COLOR],
        ['Invested', model.invested, INVESTED_COLOR],
      ]
      const lines = named.flatMap(([label, points, color]) => {
        const reading = points[i]
        return reading ? [{ label, value: formatMoneyShort(reading.value, format), color }] : []
      })
      return { title: model.netWorth[i]?.label ?? '', lines }
    },
    [model, format],
  )

  const marks = useNetWorthMarks(model.netWorth, format)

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
  const { series, legend, ariaLabel } = chartParts(model, marks)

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
            // Taller by the room the high's label takes over the plot, so the plot itself keeps its height.
            height={(narrow ? 180 : 220) + EXTREME_LABEL_ROOM - PAD.top}
            padTop={EXTREME_LABEL_ROOM}
            series={series}
            xLabels={model.axis.labels}
            refLines={[]}
            markerYears={[]}
            fitDomain
            formatValue={(c, step) => formatMoneyAxis(c, format, step)}
            ariaLabel={ariaLabel}
            tooltip={tooltip}
            stops={model.stops}
            extremes={marks}
          />
          <ChartLegend items={legend} />
        </>
      )}
    </Card>
  )
}
