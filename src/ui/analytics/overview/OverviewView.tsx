import { type ReactNode, useMemo, useState } from 'react'
import type { AnalyticsBasis, AnalyticsPeriod, CompareMode } from '#src/engine/index.ts'
import type { ExpenseModel } from '#src/ui/expenseModel.ts'
import { type ChargesState, chargesState, useHistoryWatch } from '#src/ui/useHistoryWatch.ts'
import { HistoryNote } from '../HistoryNote'
import { NeedsLine } from '../shared/NeedsLine'
import { unsavedLine } from '../unsavedMonths'
import { Card } from '#src/ui/components/primitives.tsx'
import { MonthlyTotalsTable } from '../MonthlyTotalsTable'
import type { AnalyticsView } from '../analyticsView'
import { type OverviewData, buildOverviewData } from './overviewModel'
import { buildTrendModel } from './trendChartModel'
import { HeadlineFigures } from './HeadlineFigures'
import { TrendChart } from './TrendChart'
import { PaceCard } from './PaceCard'
import { SignalsCard } from './SignalsCard'
import { AllocationBar } from './AllocationBar'
import { MoversCard } from './MoversCard'
import { BaselineCard } from './BaselineCard'
import { FixedCostsCard } from './FixedCostsCard'
import tableStyles from '../analytics.module.css'
import styles from './overview.module.css'

const BASELINE_NAME: Record<CompareMode, string> = {
  prevMonth: 'last month',
  avg3: '3-month average',
  prevYear: 'last year',
}

const WINDOW_BASELINE_NAME: Record<Exclude<AnalyticsPeriod, 'month'>, string> = {
  ytd: 'last year',
  last12: 'the year before',
}

interface Props {
  /** The row of choices, drawn from here because only the figures know whether there is anything to compare with. */
  filterRow?: ((noComparison: boolean) => ReactNode) | undefined
  model: ExpenseModel
  month: string
  basis: AnalyticsBasis
  period: AnalyticsPeriod
  compare: CompareMode
  today: string
  /** The budget month `today` falls in (rollover-aware). */
  openMonth: string
  onSelectMonth: (month: string) => void
  onShowView: (view: AnalyticsView) => void
  onUseBaselineInGoals?: ((monthlyCents: number) => void) | undefined
}

/** How am I doing? KPIs, trend, pace, signals, allocation, movers, baseline. */
export function OverviewView({
  filterRow,
  model,
  month,
  basis,
  period,
  compare,
  today,
  openMonth,
  onSelectMonth,
  onShowView,
  onUseBaselineInGoals,
}: Props) {
  useHistoryWatch(model)
  const data = useMemo(
    () => buildOverviewData(model, { month, period, compare, basis, today, openMonth }),
    [model, month, period, compare, basis, today, openMonth],
  )
  const trend = useMemo(
    () => buildTrendModel(data.kpis.series, data.unpaidByMonth),
    [data.kpis.series, data.unpaidByMonth],
  )
  const [showTable, setShowTable] = useState(false)
  const charges = chargesState(model)
  const baselineName = period === 'month' ? BASELINE_NAME[compare] : WINDOW_BASELINE_NAME[period]

  return (
    <>
      {filterRow?.(data.kpis.baseline === null)}
      <div className={styles.stack}>
        <HistoryNote model={model} />
        <Headline data={data} period={period} compare={compare} baselineName={baselineName} />
        <SignalsCard signals={data.signals} onShowView={onShowView} charges={charges} />
        <div className={styles.grid2}>
          <Card>
            <div className={styles.cardHead}>
              <h3 className={styles.cardTitle}>Trend</h3>
              <button type="button" className={styles.tableToggle} onClick={() => setShowTable((v) => !v)}>
                {showTable ? 'Hide table' : 'Table'}
              </button>
            </div>
            <TrendChart model={trend} selectedMonth={month} openMonth={openMonth} onSelectMonth={onSelectMonth} />
          </Card>
          <PaceCard pace={data.pace} isFuture={month > openMonth} unsaved={data.unsaved.pace} charges={charges} />
        </div>
        {showTable && (
          <Card title="Monthly totals" titleLevel={3} className={tableStyles.tableCard}>
            <MonthlyTotalsTable model={model} basis={basis} />
          </Card>
        )}
        <AllocationAndMovers data={data} hasEarlierMonth={model.months.some((m) => m < month)} charges={charges} />
        <FixedCostsCard items={data.fixedCosts} charges={charges} />
        <BaselineCard baseline={data.baseline} onUseInGoals={onUseBaselineInGoals} />
      </div>
    </>
  )
}

function AllocationAndMovers({
  data,
  hasEarlierMonth,
  charges,
}: {
  data: OverviewData
  hasEarlierMonth: boolean
  charges: ChargesState
}) {
  return (
    <div className={styles.grid2}>
      <AllocationBar
        allocation={data.allocation}
        throughDay={data.kpis.openDayLimit}
        unsaved={data.unsaved.allocation}
        charges={charges}
      />
      <MoversCard
        movers={data.movers}
        hasEarlierMonth={hasEarlierMonth}
        unsaved={data.unsaved.movers}
        charges={charges}
      />
    </div>
  )
}

/**
 * The headline figures, and how the open month is compared. Offline, when the months the figures compare an open month
 * with are not saved, they keep the month's own figures without the comparison and say why; when the month itself is
 * not saved they say only that.
 */
function Headline({
  data,
  period,
  compare,
  baselineName,
}: {
  data: OverviewData
  period: AnalyticsPeriod
  compare: CompareMode
  baselineName: string
}) {
  const sameDays = data.kpis.openDayLimit
  const unsaved = data.unsaved.kpis
  const days = sameDays === 1 ? 'first day' : `first ${sameDays} days`
  const openMonthNote = () => {
    if (data.kpis.baseline === null) return `The open month counts its ${days}.`
    return period === 'month'
      ? `Open month, compared with the ${days} of ${baselineName}.`
      : `The open month counts its ${days}, to match ${baselineName}.`
  }
  return (
    <>
      {unsaved && <NeedsLine>{unsavedLine(unsaved)}</NeedsLine>}
      {sameDays !== null && !unsaved && <p className={styles.sameDaysNote}>{openMonthNote()}</p>}
      {unsaved !== 'month' && <HeadlineFigures kpis={data.kpis} period={period} compare={compare} />}
    </>
  )
}
