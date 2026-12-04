/**
 * The data source for a test that opens the whole app: a dataset served in parts, which is how the app reads a
 * ledger, with the writes the test hands it. A source that serves no parts is quietly given to the app that loads
 * the whole dataset in one read, and so is a ledger whose reference cannot be read, so a test can pass over an app it
 * did not mean to open. Here that one read throws, and a test that reaches it fails.
 */
import type { ExpenseDataSource } from '../data/dataSource'
import type { ExpenseDataset } from '../domain/types'
import { type TestSource, memorySource } from './ledgerSource'

export type AppSource = TestSource & ExpenseDataSource

export const WHOLE_DATASET_READ = 'The whole dataset was read, by a test that opens the app over a ledger read in parts'

/**
 * `dataset` in parts, writable unless `extra` says otherwise. `extra` holds the writes the test answers, and any read
 * it answers in its own way. A write that the server would keep changes `dataset` on the source that is returned, so
 * that a later read finds it; or `dataset` is a function, asked on every read, for a test that keeps what is saved
 * somewhere of its own.
 */
export function appSource(
  dataset: ExpenseDataset | (() => ExpenseDataset),
  extra: Partial<Omit<ExpenseDataSource, 'load'>> = {},
): AppSource {
  const source = Object.assign(memorySource(typeof dataset === 'function' ? dataset() : dataset), {
    canWrite: true,
    ...extra,
    load(): never {
      throw new Error(WHOLE_DATASET_READ)
    },
  })
  if (typeof dataset === 'function') Object.defineProperty(source, 'dataset', { get: dataset })
  return source
}
