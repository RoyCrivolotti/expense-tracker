import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { rowsPerMonth } from '#src/domain/data/monthBound.ts'
import { askedForTransactions } from '#src/domain/data/savedRequest.ts'
import type { Transaction } from '#src/domain/types.ts'
import { isGuardFailure } from './batchGuard'
import { maybeCompletePlan, resolvePlanLink } from './dbPlanLink'
import { assertBulkInsertOwnership, assertMonthsTakeImport, bulkInsertTransactions } from './dbTransactionBulkWrite'
import { getTransactionsByIds } from './dbTransactionQuery'
import { insertRowStatement } from './dbTransactionWrite'
import { takeOverInstalment } from './dbTakeOverInstalment'
import type { Env } from './env'
import { HttpError } from './http'
import { monthFull, roomInMonthsGuard } from './monthRoom'
import { OF_KEY, answerSaved, findSaved, keyUnusedGuard, ofKey, saveOnce, storedKeyOf } from './requestKeys'

/** The label a flag brings with it, for the rows this batch has just inserted under `key`. */
function autoLabelStatement(
  env: Env,
  owner: string,
  key: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO transaction_labels (transaction_id, label_id)
     SELECT t.id, f.auto_label_id
     FROM (SELECT id, flag_id, owner FROM transactions WHERE ${OF_KEY}) t
     JOIN flags f ON f.id = t.flag_id AND f.owner = t.owner
     WHERE f.auto_label_id IS NOT NULL`,
  ).bind(...ofKey(owner, key))
}

/** The rows with their key as one batch, which D1 runs as one transaction: all of them are saved or none. */
async function insertWithKey(
  env: Env,
  owner: string,
  inputs: NewTransaction[],
  key: string,
  stored: string,
): Promise<number[]> {
  await assertBulkInsertOwnership(env, owner, inputs)
  const label = inputs.some((input) => input.flagId != null) ? [autoLabelStatement(env, owner, key)] : []
  // Only a single row can be an instalment (`insertTransactionsOnce` refuses the rest).
  const taken = await takeOverInstalment(env, owner, inputs[0]!, key, `${stored}:0`, label)
  if (taken !== null) return [taken]
  const planLink = await resolvePlanLink(env, owner, inputs[0]!)
  const guards = [
    keyUnusedGuard(env.DB, 'transactions', owner, key),
    ...roomInMonthsGuard(env.DB, owner, rowsPerMonth(inputs.map((input) => input.budgetMonth))),
  ]
  const results = await env.DB.batch<{ id: number }>([
    ...guards,
    ...inputs.map((input, i) => insertRowStatement(env, owner, input, planLink, `${stored}:${i}`)),
    ...label,
  ])
  return results.slice(guards.length, guards.length + inputs.length).map((result) => result.results[0]!.id)
}

/** A guard stopped the batch and the key has saved nothing, so it was a month without room: say which. */
async function refuseFullMonth(
  env: Env,
  owner: string,
  inputs: NewTransaction[],
): Promise<void> {
  if (inputs.length === 1) throw monthFull(inputs[0]!.budgetMonth)
  await assertMonthsTakeImport(env, owner, inputs)
}

/**
 * Saves `inputs` the first time `key` is seen, and answers every later sending of the same request with the rows the
 * first one saved, saving nothing. The same key with other rows is refused with the ones it saved.
 */
export async function insertTransactionsOnce(
  env: Env,
  owner: string,
  inputs: NewTransaction[],
  key: string,
): Promise<Transaction[]> {
  if (inputs.length === 0) return []
  // The index of an instalment is read from the rows before it, which a batch cannot do. No page sends several.
  if (inputs.length > 1 && inputs.some((input) => input.planId != null)) {
    throw new HttpError(400, 'A request with a key cannot add several instalments')
  }
  const stored = await storedKeyOf(key, askedForTransactions(inputs))
  const read = (ids: number[]) => getTransactionsByIds(env, owner, ids)
  const rows = await saveOnce({
    find: () => findSaved(env.DB, 'transactions', owner, key, stored),
    read,
    save: async () => read(await insertWithKey(env, owner, inputs, key, stored)),
    saveWithoutKey: () => bulkInsertTransactions(env, owner, inputs),
  }).catch(async (error: unknown) => {
    if (isGuardFailure(error)) await refuseFullMonth(env, owner, inputs)
    throw error
  })
  // After every sending, not only the one that saved the row: that one may have ended before it came this far.
  await maybeCompletePlan(env, owner, inputs[0]!.planId ?? null)
  return rows
}

/** What `key` has saved, or null. Throws as `insertTransactionsOnce` does when it was something else. */
export async function transactionsSavedUnder(
  env: Env,
  owner: string,
  inputs: NewTransaction[],
  key: string,
): Promise<Transaction[] | null> {
  const stored = await storedKeyOf(key, askedForTransactions(inputs))
  const found = await findSaved(env.DB, 'transactions', owner, key, stored)
  if (found === null || found === 'unsupported') return null
  return answerSaved(found, (ids) => getTransactionsByIds(env, owner, ids))
}
