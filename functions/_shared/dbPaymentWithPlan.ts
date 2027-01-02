/**
 * A new payment and the instalment plan it is the first payment of, as one batch. Made one after the other, a read of
 * the ledger in between fills the payment in from the plan (`dbInstallmentBackfill.ts`), and a payment that is then
 * refused leaves that copy behind, for the next press of Add to double.
 */
import type { PaymentWithPlan, SavedWithPlan } from '#src/domain/data/planForPayment.ts'
import { SavedDifferentlyError, askedForPaymentWithPlan } from '#src/domain/data/savedRequest.ts'
import type { InstallmentPlan, Transaction } from '#src/domain/types.ts'
import { isGuardFailure } from './batchGuard'
import { insertPlanStatement } from './dbInstallments'
import { completePlanStatement, newPlan, resolvePlanLink } from './dbPlanLink'
import { assertBulkInsertOwnership } from './dbTransactionBulkWrite'
import { getTransactionsByIds } from './dbTransactionQuery'
import { insertRowStatement, maybeApplyAutoLabelStatement } from './dbTransactionWrite'
import type { Env } from './env'
import { HttpError } from './http'
import { monthFull, roomForOneSql, roomInMonthsGuard } from './monthRoom'
import { assertOwnedAccount, assertOwnedCategory } from './ownership'
import { toInstallmentPlan, type InstallmentPlanRow } from './planningRows'
import { findSaved, keyUnusedGuard, saveOnce, storedKeyOf } from './requestKeys'

/** The request's key and what the rows keep of it, or null for a request with none. */
type Saving = { key: string; stored: string } | null

async function planById(
  env: Env,
  owner: string,
  id: number,
): Promise<InstallmentPlan | null> {
  const row = await env.DB.prepare('SELECT * FROM installment_plans WHERE id = ? AND owner = ?')
    .bind(id, owner)
    .first<InstallmentPlanRow>()
  return row && toInstallmentPlan(row)
}

async function read(
  env: Env,
  owner: string,
  id: number,
): Promise<SavedWithPlan> {
  const [transaction] = (await getTransactionsByIds(env, owner, [id])) as [Transaction?]
  // Deleted since it was found. Not a refusal: the page would take the plan for unsaved, and make another.
  if (!transaction) throw new HttpError(500, 'The payment was deleted while it was being saved')
  const plan = transaction.planId == null ? null : await planById(env, owner, transaction.planId)
  return { transaction, plan }
}

/**
 * The plan an earlier sending of the request made, when its payment was deleted since: a debit account keeps such a plan,
 * and so does a card whose plan has later payments. The payment goes back on it, as a second plan would repeat those.
 */
async function planKept(
  env: Env,
  owner: string,
  saving: Saving,
): Promise<number | null> {
  const made = saving && (await findSaved(env.DB, 'installment_plans', owner, saving.key, saving.stored))
  if (!made || made === 'unsupported') return null
  const plan = await planById(env, owner, made.ids[0]!)
  if (plan && !made.same) throw new SavedDifferentlyError(plan)
  return plan?.id ?? null
}

async function save(
  env: Env,
  owner: string,
  { payment, plan }: PaymentWithPlan,
  saving: Saving,
): Promise<SavedWithPlan> {
  await assertOwnedAccount(env, owner, plan.accountId)
  await assertOwnedCategory(env, owner, plan.categoryId)
  await assertBulkInsertOwnership(env, owner, [payment])
  const installmentIndex = plan.startInstallmentIndex
  const planId = await planKept(env, owner, saving)
  const link = (await resolvePlanLink(env, owner, { planId, installmentIndex })) ?? {
    planId: newPlan(owner),
    installmentIndex,
  }
  const storedAs = saving ? `${saving.stored}:0` : undefined
  const before = [
    ...(saving ? [keyUnusedGuard(env.DB, 'transactions', owner, saving.key)] : []),
    // Ahead of the plan, since the insert of a payment that has no room passes, and would leave the plan alone.
    ...roomInMonthsGuard(env.DB, owner, new Map([[payment.budgetMonth, 1]])),
    ...(planId === null ? [insertPlanStatement(env, owner, plan, storedAs)] : []),
  ]
  const newRow = { sql: '(SELECT MAX(id) FROM transactions WHERE owner = ?)', params: [owner] }
  const results = await env.DB.batch<{ id: number }>([
    ...before,
    insertRowStatement(env, owner, payment, link, storedAs),
    completePlanStatement(env, owner, link.planId),
    ...(payment.flagId != null ? [maybeApplyAutoLabelStatement(env, owner, newRow, payment.flagId)] : []),
  ])
  return read(env, owner, results[before.length]!.results[0]!.id)
}

/** A guard stopped the batch and the key has saved nothing, so the month was full, unless a row has left it since. */
async function whyStopped(
  env: Env,
  owner: string,
  month: string,
  error: unknown,
): Promise<unknown> {
  const { sql, params } = roomForOneSql(owner, month)
  const room = await env.DB.prepare(`SELECT ${sql} AS ok`)
    .bind(...params)
    .first<{ ok: number }>()
  return room?.ok ? error : monthFull(month)
}

/**
 * Saves the payment and its plan, or neither. A repeat of the request under `requestKey` is answered with what the first
 * one saved, as it is now, and saves nothing. The payment is what says that it was saved: the plan can be deleted, or the
 * payment taken off it, and the payment is there all the same.
 */
export async function createTransactionWithPlan(
  env: Env,
  owner: string,
  input: PaymentWithPlan,
  requestKey?: string,
): Promise<SavedWithPlan> {
  const once = async (key: string) => {
    const stored = await storedKeyOf(key, askedForPaymentWithPlan(input))
    return saveOnce({
      find: () => findSaved(env.DB, 'transactions', owner, key, stored),
      read: ([id]) => read(env, owner, id!),
      save: () => save(env, owner, input, { key, stored }),
      saveWithoutKey: () => save(env, owner, input, null),
    })
  }
  try {
    return await (requestKey === undefined ? save(env, owner, input, null) : once(requestKey))
  } catch (error) {
    throw isGuardFailure(error) ? await whyStopped(env, owner, input.payment.budgetMonth, error) : error
  }
}
