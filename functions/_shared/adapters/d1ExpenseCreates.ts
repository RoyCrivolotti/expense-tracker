import type { ExpenseLedgerCreates } from '#src/domain/ports/expenseLedger.ts'
import type { Env } from '../env'
import { insertTransactionsOnce, transactionsSavedUnder } from '../dbInsertOnce'
import { bulkInsertTransactions } from '../dbTransactionBulkWrite'
import { insertTransaction } from '../dbTransactionWrite'

/** Adding transactions. A request with a key is saved once however often it is sent. */
export function ledgerCreates(env: Env): ExpenseLedgerCreates {
  return {
    insertTransaction: async (
      owner,
      input,
      requestKey,
    ) =>
      requestKey === undefined
        ? insertTransaction(env, owner, input)
        : (await insertTransactionsOnce(env, owner, [input], requestKey))[0]!,
    bulkInsertTransactions: (
      owner,
      inputs,
      requestKey,
    ) =>
      requestKey === undefined
        ? bulkInsertTransactions(env, owner, inputs)
        : insertTransactionsOnce(env, owner, inputs, requestKey),
    transactionsSavedUnder: (
      owner,
      inputs,
      requestKey,
    ) => transactionsSavedUnder(env, owner, inputs, requestKey),
  }
}
