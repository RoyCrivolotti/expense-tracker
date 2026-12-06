/**
 * One assembly point for everything the Overview shows, so the view renders data
 * and the engine stays the only place that computes it.
 */
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { sumsOf } from '#src/ui/modelSums.ts'
import { type Unsaved, averageMonths, comparedMonths, paceMonths, unsavedFor } from '../unsavedMonths'
import type {
  Allocation,
  AnalyticsBasis,
  FixedCostItem,
  AnalyticsPeriod,
  AnalyticsSignal,
  CompareMode,
  Mover,
  OverviewKpis,
  SpendingBaseline,
  SpendingPace,
} from '#src/engine/index.ts'
import {
  classifierFromGroups,
  classifyFixedSpend,
  computeAllocation,
  computeCashReconciliation,
  computeMovers,
  computeOverviewKpis,
  computeSignals,
  computeSpendingBaseline,
  computeSpendingPace,
  detectedFixedCosts,
  priorBudgetMonth,
  sameDaysCut,
  unpaidExpenseCents,
} from '#src/engine/index.ts'

export interface OverviewData {
  kpis: OverviewKpis
  pace: SpendingPace
  allocation: Allocation
  movers: Mover[]
  signals: AnalyticsSignal[]
  baseline: SpendingBaseline | null
  /** What counts as fixed this month, for the reference list. */
  fixedCosts: FixedCostItem[]
  /** Unpaid card cents per spark month, for the trend's hatched caps. */
  unpaidByMonth: Map<string, number>
  /** The cards that read rows of a month this device has only the totals of, offline (`unsavedFor`). */
  unsaved: OverviewUnsaved
}

export interface OverviewUnsaved {
  /** Only while the month is open: then the tiles read its rows and those of the months they compare it with. */
  kpis: Unsaved
  allocation: Unsaved
  pace: Unsaved
  movers: Unsaved
}

/**
 * Which cards read rows this device does not have: the KPI tiles read the open month and the months they compare it
 * with, the allocation reads the month, the pace the month before too, and movers the three before.
 */
function unsavedOf(
  model: ExpenseModel,
  { month, period, compare }: OverviewOptions,
  kpis: OverviewKpis,
): OverviewUnsaved {
  return {
    kpis:
      kpis.openDayLimit === null
        ? null
        : unsavedFor(model, month, comparedMonths(model.months, month, period, compare)),
    allocation: unsavedFor(model, month, []),
    pace: unsavedFor(model, month, paceMonths(model.months, month)),
    movers: unsavedFor(model, month, averageMonths(model.months, month)),
  }
}

/**
 * What can be shown of the KPI tiles and the signals, and why the rest cannot: a hint must not say what its card
 * cannot, and the tiles keep their own month's figures but not a comparison with months this device lacks.
 */
function shown(
  model: ExpenseModel,
  options: OverviewOptions,
  { kpis, signals }: { kpis: OverviewKpis; signals: AnalyticsSignal[] },
): { kpis: OverviewKpis; signals: AnalyticsSignal[]; unsaved: OverviewUnsaved } {
  const unsaved = unsavedOf(model, options, kpis)
  return {
    kpis: unsaved.kpis === 'earlier' ? { ...kpis, baseline: null } : kpis,
    signals: signals.filter((s) => !(s.kind === 'pace' && unsaved.pace) && !(s.kind === 'mover' && unsaved.movers)),
    unsaved,
  }
}

/** Unpaid card cents per spark month, for the trend's hatched caps; none on a paid-only basis. */
function unpaidOf(
  kpis: OverviewKpis,
  summed: ExpenseModel['dataset']['transactions'],
  basis: AnalyticsBasis,
): Map<string, number> {
  return new Map(kpis.series.map((s) => [s.month, basis === 'committed' ? unpaidExpenseCents(summed, s.month) : 0]))
}

export interface OverviewOptions {
  month: string
  period: AnalyticsPeriod
  compare: CompareMode
  basis: AnalyticsBasis
  today: string
  /** The budget month `today` falls in (rollover-aware). */
  openMonth: string
}

/**
 * The totals, the baseline and the cash rows only add amounts, so they take the rows the model sums
 * (`sums`); everything that reads dates, descriptions or a series takes the real rows, with the series of
 * the whole history when the model holds only part of it (see docs/ENGINE-HISTORY.md).
 */
export function buildOverviewData(
  model: ExpenseModel,
  opts: OverviewOptions,
): OverviewData {
  const { dataset, months, history } = model
  const { transactions, categories, installmentPlans, goalScenarios } = dataset
  const summed = sumsOf(model).transactions
  const { month, period, compare, basis, today, openMonth } = opts
  const rolloverDay = dataset.settings.budgetRolloverDay

  const classifier = history ? classifierFromGroups(history.groups) : classifyFixedSpend(transactions)
  const kpis = computeOverviewKpis(summed, {
    months,
    month,
    period,
    compare,
    basis,
    today,
    openMonth,
    rolloverDay,
  })
  const pace = computeSpendingPace(transactions, categories, installmentPlans, classifier, {
    month,
    today,
    openMonth,
    rolloverDay,
    basis,
    prevMonth: months.includes(priorBudgetMonth(month)) ? priorBudgetMonth(month) : null,
    ...(history ? { fixedGroups: history.groups } : {}),
  })
  const movers = computeMovers(transactions, categories, classifier, {
    months,
    month,
    basis,
    today,
    openMonth,
    rolloverDay,
  })
  const cashRows = computeCashReconciliation(summed, dataset.accounts, dataset.settings, dataset.cashActuals)
  const read = shown(model, opts, { kpis, signals: computeSignals({ pace, movers, cashRows, openMonth }) })
  return {
    kpis: read.kpis,
    pace,
    allocation: computeAllocation(
      transactions,
      classifier,
      month,
      basis,
      sameDaysCut(month, today, openMonth, rolloverDay),
    ),
    movers,
    signals: read.signals,
    baseline: computeSpendingBaseline(summed, installmentPlans, goalScenarios, {
      months,
      month,
      basis,
    }),
    unpaidByMonth: unpaidOf(kpis, summed, basis),
    unsaved: read.unsaved,
    fixedCosts: detectedFixedCosts(transactions, installmentPlans, categories, month, history?.groups),
  }
}
