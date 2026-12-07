/**
 * The two readings the Spending view makes of the model, apart from the view so that a test can run them
 * over a model that holds every row and over one that holds a window, and compare them.
 */
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { sumsOf } from '#src/ui/modelSums.ts'
import type { AnalyticsBasis, SpendingGroupBy } from '#src/engine/index.ts'
import {
  classifierFromGroups,
  computeSpendingGroupDetail,
  computeSpendingGroups,
  sameDaysCut,
} from '#src/engine/index.ts'
import { isCellRow } from '#src/domain/ledger/index.ts'
import { averageMonths, monthUnsaved, trendMonths, unsavedFor } from '../unsavedMonths'

const TOP_COUNT = 5

export interface SpendingQuery {
  month: string
  basis: AnalyticsBasis
  groupBy: SpendingGroupBy
  today: string
  /** The budget month `today` falls in (rollover-aware). */
  openMonth: string
}

/**
 * The groups and their detail add a 12 month trend of sums beside the rows of the viewed month, so they
 * read the model's sums, with the classifier of the whole history when the model has only part of it.
 */
function source(model: ExpenseModel) {
  return {
    transactions: sumsOf(model).transactions,
    categories: model.dataset.categories,
    ...(model.history ? { classifier: classifierFromGroups(model.history.groups) } : {}),
  }
}

export function spendingRows(
  model: ExpenseModel,
  query: SpendingQuery,
) {
  return computeSpendingGroups(
    { ...source(model), labels: model.dataset.labels },
    { ...query, months: model.months, rolloverDay: model.dataset.settings.budgetRolloverDay },
  )
}

/**
 * The detail lists the month's biggest expenses from the rows it is given, which are the sums. A month the
 * model holds only as sums has a cell row where its spending is, and a cell is not a transaction to show, so
 * only real rows are listed: the engine hands back every candidate and the largest real ones are kept, and a
 * month that is not held lists none of the rows it has not got.
 */
export function spendingDetail(
  model: ExpenseModel,
  query: SpendingQuery & { months: string[]; key: string },
) {
  const detail = computeSpendingGroupDetail(source(model), {
    ...query,
    topCount: Infinity,
    rolloverDay: model.dataset.settings.budgetRolloverDay,
  })
  return { ...detail, topTransactions: detail.topTransactions.filter((t) => !isCellRow(t)).slice(0, TOP_COUNT) }
}

/** What the Spending view cannot show offline, for a month or a trend whose rows are not on this device. */
export interface SpendingUnsaved {
  /**
   * The rows of the grouping: by fixed or flexible, label or description, each row and its trend read rows; by
   * category, only while the month is open and its own rows are not here, since it is cut to the days so far.
   */
  groups: boolean
  /**
   * The change against the 3-month average, by category while the month is open: the three months before are cut to
   * the same days, which needs their rows. The amounts are right without them, so only the changes are left out.
   */
  changes: boolean
  /** The item counts, and the biggest expenses in a row's detail: a category's amounts are totals, its counts are not. */
  rows: boolean
}

/** Which parts of the Spending view read rows that are not on this device, offline on a window's copy. */
export function spendingUnsaved(
  model: ExpenseModel,
  { month, groupBy, today, openMonth }: Pick<SpendingQuery, 'month' | 'groupBy' | 'today' | 'openMonth'>,
): SpendingUnsaved {
  const rows = monthUnsaved(model, month)
  if (groupBy !== 'category')
    return { groups: unsavedFor(model, month, trendMonths(model.months, month)) !== null, changes: false, rows }
  const open = sameDaysCut(month, today, openMonth, model.dataset.settings.budgetRolloverDay) !== null
  const unsaved = open ? unsavedFor(model, month, averageMonths(model.months, month)) : null
  return { groups: unsaved === 'month', changes: unsaved === 'earlier', rows }
}
