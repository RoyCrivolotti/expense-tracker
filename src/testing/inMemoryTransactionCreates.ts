import type { NewTransaction } from '../domain/data/dataSource'
import { monthOverflowMessage, rowsPerMonth } from '../domain/data/monthBound'
import { SavedDifferentlyError, askedForTransactions } from '../domain/data/savedRequest'
import type { ExpenseLedgerCreates } from '../domain/ports/expenseLedger'
import type { Transaction } from '../domain/types'
import { assertMonthsHaveRoom } from './inMemoryGuards'
import { derivedTransactions, type InMemoryState, type Op, type OwnerStore, using } from './inMemoryStore'
import { insertOne } from './inMemoryTransactionWrites'

/** Mirrors `insertTransactionsOnce`: what the key saved, or a refusal when that was something else. */
function savedUnder(
  store: OwnerStore,
  inputs: NewTransaction[],
  requestKey: string,
): Transaction[] | null {
  const request = store.savedUnder.get(requestKey)
  const rows = derivedTransactions(store).filter((row) => request?.ids.includes(row.id))
  if (!request || rows.length === 0) return null
  if (request.asked !== askedForTransactions(inputs)) throw new SavedDifferentlyError(rows)
  return rows
}

function insertOnce(
  store: OwnerStore,
  inputs: NewTransaction[],
  requestKey: string | undefined,
  insert: () => Transaction[],
): Transaction[] {
  if (requestKey === undefined) return insert()
  const before = savedUnder(store, inputs, requestKey)
  if (before) return before
  const saved = insert()
  store.savedUnder.set(requestKey, { ids: saved.map((row) => row.id), asked: askedForTransactions(inputs) })
  return saved
}

export const transactionsSavedUnder: Op<'transactionsSavedUnder'> = (
  state,
  owner,
  inputs,
  requestKey,
) => Promise.resolve(savedUnder(state.storeFor(owner), inputs, requestKey))

export const insertTransaction: Op<'insertTransaction'> = (
  state,
  owner,
  input,
  requestKey,
) => Promise.resolve(insertOnce(state.storeFor(owner), [input], requestKey, () => [insertOne(state, owner, input)])[0]!)

export const bulkInsertTransactions: Op<'bulkInsertTransactions'> = (
  state,
  owner,
  inputs,
  requestKey,
) => {
  const store = state.storeFor(owner)
  return Promise.resolve(
    insertOnce(store, inputs, requestKey, () => {
      // Mirrors the D1 adapter, which refuses the whole request before the first row is written.
      assertMonthsHaveRoom(store, rowsPerMonth(inputs.map((input) => input.budgetMonth)), monthOverflowMessage)
      return inputs.map((input) => insertOne(state, owner, input))
    }),
  )
}

export function ledgerCreates(state: InMemoryState): ExpenseLedgerCreates {
  return {
    insertTransaction: using(state, insertTransaction),
    bulkInsertTransactions: using(state, bulkInsertTransactions),
    transactionsSavedUnder: using(state, transactionsSavedUnder),
  }
}
