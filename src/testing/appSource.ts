/**
 * The data source for a test that opens the whole app: a dataset served in parts, which is how the app reads a
 * ledger, with the writes the test hands it.
 */
import type { ExpenseDataSource } from '../data/dataSource'
import type { ExpenseDataset } from '../domain/types'
import { type TestSource, memorySource } from './ledgerSource'

export type AppSource = TestSource & ExpenseDataSource

/**
 * `dataset` in parts, writable unless `extra` says otherwise. `extra` holds the writes the test answers, and any read
 * it answers in its own way. A write that the server would keep changes `dataset` on the source that is returned, so
 * that a later read finds it; or `dataset` is a function, asked on every read, for a test that keeps what is saved
 * somewhere of its own.
 */
export function appSource(
  dataset: ExpenseDataset | (() => ExpenseDataset),
  extra: Partial<ExpenseDataSource> = {},
): AppSource {
  const source = Object.assign(memorySource(typeof dataset === 'function' ? dataset() : dataset), {
    canWrite: true,
    ...extra,
  })
  if (typeof dataset === 'function') Object.defineProperty(source, 'dataset', { get: dataset })
  return source
}
