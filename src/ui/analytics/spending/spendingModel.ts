/**
 * The two readings the Spending view makes of the model, apart from the view so that a test can run them
 * over a model that holds every row and over one that holds a window, and compare them.
 */
import type { ExpenseModel } from '#src/ui/useExpenseData.ts'
import { sumsOf } from '#src/ui/modelSums.ts'
import type { AnalyticsBasis, SpendingGroupBy } from '#src/engine/index.ts'
import { classifierFromGroups, computeSpendingGroupDetail, computeSpendingGroups } from '#src/engine/index.ts'
import { isCellRow } from '#src/domain/ledger/index.ts'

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
