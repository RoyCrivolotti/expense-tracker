import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { rowsPerMonth } from '#src/domain/data/monthBound.ts'
import type { Transaction } from '#src/domain/types.ts'
import { isGuardFailure } from './batchGuard'
import { assertBulkInsertOwnership, assertMonthsTakeImport } from './dbTransactionBulkWrite'
import { getTransactionsByIds } from './dbTransactionQuery'
import { insertRowStatement } from './dbTransactionWrite'
import type { Env } from './env'
import { HttpError } from './http'
import { roomInMonthsGuard } from './monthRoom'
import {
  findSavedRequest,
  forgetOldRequestsStatement,
  hashOfRequest,
  keyUsedForOtherRows,
  savedInBatch,
  saveRequestStatement,
  type SavedRequest,
} from './savedRequests'

/** The label a flag brings with it, for the rows this batch has just inserted: the `n` newest of the table. */
function autoLabelNewRowsStatement(
  env: Env,
  owner: string,
  n: number,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO transaction_labels (transaction_id, label_id)
     SELECT t.id, f.auto_label_id
     FROM transactions t JOIN flags f ON f.id = t.flag_id AND f.owner = t.owner
     WHERE t.id > (SELECT MAX(id) FROM transactions) - ? AND t.owner = ? AND f.auto_label_id IS NOT NULL`,
  ).bind(n, owner)
}

/** The rows and their key as one batch, which D1 runs as one transaction: all of it is saved or none. */
async function insertWithKey(
  env: Env,
  owner: string,
  inputs: NewTransaction[],
  request: { key: string; asked: string },
): Promise<SavedRequest> {
  await assertBulkInsertOwnership(env, owner, inputs)
  await assertMonthsTakeImport(env, owner, inputs)
  const now = new Date()
  const results = await env.DB.batch([
    ...roomInMonthsGuard(env.DB, owner, rowsPerMonth(inputs.map((input) => input.budgetMonth))),
    ...inputs.map((input) => insertRowStatement(env, owner, input, null)),
    ...(inputs.some((input) => input.flagId != null) ? [autoLabelNewRowsStatement(env, owner, inputs.length)] : []),
    forgetOldRequestsStatement(env.DB, owner, now),
    saveRequestStatement(env.DB, owner, { ...request, rows: inputs.length }, now),
  ])
  return savedInBatch(results.at(-1))
}

/** The rows of a saved request in the order they were sent, as they are now. */
function rowsOf(
  env: Env,
  owner: string,
  saved: SavedRequest,
): Promise<Transaction[]> {
  return getTransactionsByIds(
    env,
    owner,
    Array.from({ length: saved.rows }, (_, i) => saved.lastId - saved.rows + 1 + i),
  )
}

/**
 * Saves `inputs` the first time `key` is seen, and answers every later sending of the same request with the rows the
 * first one saved, saving nothing. Two sendings that arrive together both try, and the unique index lets one through.
 *
 * Whatever stops this one, the key is looked up again before that is passed on: the other sending may have been saved in
 * between, and then its rows may be the very reason for the refusal (a month they filled), which would tell the page
 * that nothing was saved. It also answers rightly when the batch was saved and D1's own answer was lost.
 */
export async function bulkInsertOnce(
  env: Env,
  owner: string,
  inputs: NewTransaction[],
  key: string,
): Promise<Transaction[]> {
  // The index of an instalment is read from the rows before it, which a batch cannot do. No page sends one here.
  if (inputs.some((input) => input.planId != null)) {
    throw new HttpError(400, 'A request with a key cannot add instalments to a plan')
  }
  const asked = await hashOfRequest(inputs)
  const again = async (): Promise<SavedRequest | null> => {
    const found = await findSavedRequest(env.DB, owner, key)
    if (found && found.asked !== asked) throw keyUsedForOtherRows()
    return found
  }
  const saved =
    (await again()) ??
    (await insertWithKey(env, owner, inputs, { key, asked }).catch(async (error: unknown) => {
      const meanwhile = await again()
      if (meanwhile) return meanwhile
      // Another write filled a month between the check and the batch: say which.
      if (isGuardFailure(error)) await assertMonthsTakeImport(env, owner, inputs)
      throw error
    }))
  return rowsOf(env, owner, saved)
}
