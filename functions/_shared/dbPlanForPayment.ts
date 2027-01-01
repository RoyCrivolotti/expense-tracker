/**
 * A new instalment plan for a payment that is already saved. The plan and the payment's place in it are one batch: a read
 * of the ledger fills in the due payments of a plan on a deferred card (`dbInstallmentBackfill.ts`), and one that found
 * the plan without the payment would add the same payment a second time.
 */
import { BULK_REVISION_MESSAGE } from '#src/domain/data/bulkEdit.ts'
import type { PlanForPayment, PlannedPayment } from '#src/domain/data/planForPayment.ts'
import { askedForPlanOfPayment } from '#src/domain/data/savedRequest.ts'
import { asReturned, withUnteaching } from './adapters/d1CaptureCorrections'
import { guardSql, isGuardFailure } from './batchGuard'
import { insertPlanStatement } from './dbInstallments'
import { deleteEmptiedPlanStatements } from './dbPlanLink'
import { getTransactionsByIds } from './dbTransactionQuery'
import { updateRowStatement, whyNotUpdated } from './dbTransactionRowUpdate'
import { maybeApplyAutoLabelStatement } from './dbTransactionWrite'
import { assertAmountSignAgainstRow, assertPatchOwnership } from './dbWriteGuards'
import type { Env } from './env'
import { HttpError } from './http'
import { assertOwnedAccount, assertOwnedCategory } from './ownership'
import { toInstallmentPlan, type InstallmentPlanRow } from './planningRows'
import { findSaved, keyUnusedGuard, saveOnce, storedKeyOf } from './requestKeys'

/** The plan the batch has just made: ids only grow, and nothing else writes while the batch runs. */
const NEW_PLAN = '(SELECT MAX(id) FROM installment_plans WHERE owner = ?)'

async function read(
  env: Env,
  owner: string,
  id: number,
  planId: number,
): Promise<PlannedPayment> {
  const [transaction] = await getTransactionsByIds(env, owner, [id])
  // A repeat may come after the payment was deleted. The plan alone is not what was asked for.
  if (!transaction) throw new HttpError(404, 'Transaction not found')
  const plan = await env.DB.prepare('SELECT * FROM installment_plans WHERE id = ? AND owner = ?')
    .bind(planId, owner)
    .first<InstallmentPlanRow>()
  if (!plan) throw new HttpError(404, 'Installment plan not found')
  return { transaction, plan: toInstallmentPlan(plan) }
}

/** `saving` is the request's key and what the plan keeps of it, or null for a request with none. */
async function save(
  env: Env,
  owner: string,
  id: number,
  { payment, plan, seenPlanId }: PlanForPayment,
  saving: { key: string; stored: string } | null,
): Promise<PlannedPayment> {
  await assertOwnedAccount(env, owner, plan.accountId)
  await assertOwnedCategory(env, owner, plan.categoryId)
  await assertPatchOwnership(env, owner, payment)
  await assertAmountSignAgainstRow(env, owner, id, payment)
  const link = {
    sets: [`plan_id = ${NEW_PLAN}`, 'installment_index = ?'],
    values: [owner, plan.startInstallmentIndex],
  }
  const before = [
    ...(saving ? [keyUnusedGuard(env.DB, 'installment_plans', owner, saving.key)] : []),
    // A page that has not seen the plan the payment is on would put it on a second one, and leave the first without it.
    env.DB.prepare(guardSql('EXISTS (SELECT 1 FROM transactions WHERE id = ? AND owner = ? AND plan_id IS ?)')).bind(
      id,
      owner,
      seenPlanId,
    ),
    ...deleteEmptiedPlanStatements(env, owner, [id]),
  ]
  const results = await env.DB.batch<InstallmentPlanRow>([
    ...before,
    insertPlanStatement(env, owner, plan, saving ? `${saving.stored}:0` : undefined),
    updateRowStatement(env, owner, id, payment, link),
    // The edit takes no row when the payment is gone or its new month is full, and then there is no plan either.
    env.DB.prepare(
      guardSql(`EXISTS (SELECT 1 FROM transactions WHERE id = ? AND owner = ? AND plan_id = ${NEW_PLAN})`),
    ).bind(id, owner, owner),
    // The payment is the plan's last one, which completes it (`maybeCompletePlan`).
    env.DB.prepare(
      `UPDATE installment_plans SET active = 0
       WHERE id = ${NEW_PLAN} AND active = 1 AND start_installment_index >= total_count
         AND EXISTS (SELECT 1 FROM transactions WHERE id = ? AND owner = ? AND cancelled = 0)`,
    ).bind(owner, id, owner),
    ...(payment.flagId != null ? [maybeApplyAutoLabelStatement(env, owner, id, payment.flagId)] : []),
  ])
  return read(env, owner, id, results[before.length]!.results[0]!.id)
}

/** Which guard did not hold: the payment is on another plan than the page showed, or the edit took no row. */
async function whyRefused(
  env: Env,
  owner: string,
  id: number,
  { payment, seenPlanId }: PlanForPayment,
): Promise<HttpError> {
  const row = await env.DB.prepare('SELECT plan_id FROM transactions WHERE id = ? AND owner = ?')
    .bind(id, owner)
    .first<{ plan_id: number | null }>()
  if (row && row.plan_id !== seenPlanId) return new HttpError(409, BULK_REVISION_MESSAGE)
  return whyNotUpdated(env, owner, id, payment)
}

/**
 * Makes `input.plan`, and the payment `id` its first instalment with the edit in `input.payment`, or changes nothing. A
 * repeat of the request under `requestKey` is answered with what the first one saved, as it is now, and changes nothing.
 */
export async function addPlanToTransaction(
  env: Env,
  owner: string,
  id: number,
  input: PlanForPayment,
  requestKey?: string,
): Promise<PlannedPayment> {
  const write = (saving: { key: string; stored: string } | null) =>
    withUnteaching(
      env.DB,
      owner,
      [id],
      () => save(env, owner, id, input, saving),
      (payment, { transaction }) => asReturned(payment, transaction),
    )
  const once = async (key: string) => {
    const stored = await storedKeyOf(key, askedForPlanOfPayment(id, input))
    return saveOnce({
      find: () => findSaved(env.DB, 'installment_plans', owner, key, stored),
      read: ([planId]) => read(env, owner, id, planId!),
      save: () => write({ key, stored }),
      saveWithoutKey: () => write(null),
    })
  }
  try {
    return await (requestKey === undefined ? write(null) : once(requestKey))
  } catch (error) {
    throw isGuardFailure(error) ? await whyRefused(env, owner, id, input) : error
  }
}
