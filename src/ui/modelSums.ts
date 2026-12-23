import type { ExpenseDataset } from '../types'
import type { ExpenseModel } from './useExpenseData'

/**
 * The dataset for the engines that only add amounts: see `ExpenseModel.sums`.
 *
 * It lives apart from `buildExpenseModel` on purpose: the lazy tabs import it, and importing that module from them
 * makes the bundler split React DOM out of the entry chunk into one more file to load before the first paint.
 */
/**
 * Whether the model is of a ledger held as a window, which every ledger read in parts is: the screens read the counts,
 * the series and "select all" from the server for one. The model carries the answer as `sums`, which a window has even
 * while every month it holds is rows; a model built from a whole dataset (`buildExpenseModel`) has none.
 */
export function isWindow(model: Pick<ExpenseModel, 'sums'>): boolean {
  return model.sums !== undefined
}

export function sumsOf(model: Pick<ExpenseModel, 'dataset' | 'sums'>): ExpenseDataset {
  return model.sums ?? model.dataset
}
