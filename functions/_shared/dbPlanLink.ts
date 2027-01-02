import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import type { Env } from './env'
import { HttpError } from './http'
import { assertOwnedPlan } from './ownership'
import { IN_ID_LIST, idList } from './sqlIdList'
import type { Sql } from './transactionQuerySql'

interface PlanLinkInput {
  planId?: number | null
  installmentIndex?: number
}

/**
 * Resolve the installment link for a plan-bound write. The index is
 * server-assigned from recorded progress unless one is supplied explicitly;
 * duplicates are rejected before the write so a clear 400 is returned instead
 * of a unique-index failure. On update, `excludeId` skips the row being saved
 * so re-saving it at its own index (or moving plans) is allowed.
 */
export async function resolvePlanLink(
  env: Env,
  owner: string,
  input: PlanLinkInput,
  excludeId?: number,
): Promise<{ planId: number; installmentIndex: number } | null> {
  if (input.planId == null) return null
  await assertOwnedPlan(env, owner, input.planId)
  const start = await env.DB.prepare(
    'SELECT start_installment_index AS s FROM installment_plans WHERE id = ? AND owner = ?',
  )
    .bind(input.planId, owner)
    .first<{ s: number }>()
  const guard = excludeId != null ? ' AND id != ?' : ''
  const maxArgs = excludeId != null ? [owner, input.planId, excludeId] : [owner, input.planId]
  const max = await env.DB.prepare(
    `SELECT MAX(installment_index) AS m FROM transactions WHERE owner = ? AND plan_id = ?${guard}`,
  )
    .bind(...maxArgs)
    .first<{ m: number | null }>()
  const nextIndex = max?.m != null ? max.m + 1 : (start?.s ?? 1)
  const installmentIndex = input.installmentIndex ?? nextIndex
  const dupArgs =
    excludeId != null ? [owner, input.planId, installmentIndex, excludeId] : [owner, input.planId, installmentIndex]
  const dup = await env.DB.prepare(
    `SELECT 1 AS ok FROM transactions WHERE owner = ? AND plan_id = ? AND installment_index = ?${guard}`,
  )
    .bind(...dupArgs)
    .first<{ ok: number }>()
  if (dup) throw new HttpError(400, 'Installment already recorded for this index')
  return { planId: input.planId, installmentIndex }
}

/**
 * Close out a plan once its final installment is recorded — the same end state
 * as the manual "Complete" toggle in the plans modal. Checked from the row D1
 * actually persisted rather than the write's input, so it catches a link, a
 * re-link, and an un-cancel alike (an update can flip `cancelled` back to false
 * with no `planId` in the patch at all).
 */
export async function maybeCompletePlan(
  env: Env,
  owner: string,
  planId: number | null,
): Promise<void> {
  if (planId == null) return
  const plan = await env.DB.prepare(
    'SELECT total_count AS t, active AS a FROM installment_plans WHERE id = ? AND owner = ?',
  )
    .bind(planId, owner)
    .first<{ t: number; a: number }>()
  if (!plan || !plan.a) return
  const last = await env.DB.prepare(
    'SELECT MAX(installment_index) AS m FROM transactions WHERE owner = ? AND plan_id = ? AND cancelled = 0',
  )
    .bind(owner, planId)
    .first<{ m: number | null }>()
  if (last?.m == null || last.m < plan.t) return
  await env.DB.prepare(
    "UPDATE installment_plans SET active = 0, updated_at = datetime('now') WHERE id = ? AND owner = ?",
  )
    .bind(planId, owner)
    .run()
}

/** The plan a batch has just made: ids only grow, and nothing else writes while the batch runs. */
export const newPlan = (owner: string): Sql => ({
  sql: '(SELECT MAX(id) FROM installment_plans WHERE owner = ?)',
  params: [owner],
})

/** An id as SQL: one that is known, or one the batch will have made by then. */
export function idSql(id: number | null | Sql): Sql {
  if (id === null) return { sql: 'NULL', params: [] }
  return typeof id === 'number' ? { sql: '?', params: [id] } : id
}

/** `maybeCompletePlan` as one statement, for the batch that puts the payment on the plan. */
export function completePlanStatement(
  env: Env,
  owner: string,
  planId: number | Sql,
): D1PreparedStatement {
  const plan = idSql(planId)
  return env.DB.prepare(
    `UPDATE installment_plans SET active = 0, updated_at = datetime('now')
     WHERE id = ${plan.sql} AND owner = ? AND active = 1 AND total_count <= (
       SELECT MAX(installment_index) FROM transactions t
       WHERE t.owner = installment_plans.owner AND t.plan_id = installment_plans.id AND t.cancelled = 0)`,
  ).bind(...plan.params, owner)
}

/**
 * Deletes each card plan that is left with no payment once `ids` are taken off theirs: the next read of the ledger would
 * fill it in again from its first payment (`dbInstallmentBackfill.ts`). As there, only a card paid monthly counts, since
 * on a debit account each payment is logged by hand and a plan with none yet is a plan like any other, and a cancelled
 * payment is none, so one that is left behind comes off the plan. `withPaymentsOff` is the same rule for the page.
 *
 * First in the batch that takes the payments off, so what each is on is read in that batch. `stayOn` is the plan that
 * they are on afterwards, if any.
 */
export function deleteEmptiedPlanStatements(
  env: Env,
  owner: string,
  ids: number[],
  stayOn: number | null = null,
): D1PreparedStatement[] {
  const list = idList(ids)
  const emptied = `SELECT p.id FROM installment_plans p
     JOIN accounts a ON a.id = p.account_id AND a.owner = p.owner AND a.settlement = 'deferred'
     WHERE p.owner = ? AND p.id IS NOT ? AND p.id IN (SELECT plan_id FROM transactions WHERE owner = ? AND id ${IN_ID_LIST})
       AND NOT EXISTS (
         SELECT 1 FROM transactions t
         WHERE t.owner = p.owner AND t.plan_id = p.id AND t.cancelled = 0 AND NOT (t.id ${IN_ID_LIST})
       )`
  const which = [owner, stayOn, owner, list, list]
  return [
    env.DB.prepare(
      `UPDATE transactions SET plan_id = NULL, installment_index = NULL
       WHERE owner = ? AND NOT (id ${IN_ID_LIST}) AND plan_id IN (${emptied})`,
    ).bind(owner, list, ...which),
    env.DB.prepare(`DELETE FROM installment_plans WHERE id IN (${emptied})`).bind(...which),
  ]
}

/**
 * Has each card plan keep the highest number among the payments `ids` that are taken off it, so that the next read of the
 * ledger does not create them again (`dbInstallmentBackfill.ts`). On a debit account nothing is created, and a payment
 * that is gone is one to log.
 *
 * Before the statement that takes the payments off and after `deleteEmptiedPlanStatements`, in the same batch. `stayOn`
 * is as there.
 */
export function keepTakenOffStatement(
  env: Env,
  owner: string,
  ids: number[],
  stayOn: number | null = null,
): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE installment_plans SET created_through = taken.last
     FROM (SELECT plan_id, MAX(installment_index) AS last FROM transactions
           WHERE owner = ? AND id ${IN_ID_LIST} AND plan_id IS NOT NULL GROUP BY plan_id) AS taken
     WHERE installment_plans.id = taken.plan_id AND installment_plans.owner = ? AND installment_plans.id IS NOT ?
       AND account_id IN (SELECT id FROM accounts WHERE owner = ? AND settlement = 'deferred')
       AND COALESCE(created_through, 0) < taken.last`,
  ).bind(owner, idList(ids), owner, stayOn, owner)
}

/**
 * Column assignments for an update's plan link. Absent `planId` means no change;
 * an explicit `null` unlinks; a plan id links/moves (index resolved, self-excluded).
 */
export async function planLinkColumns(
  env: Env,
  owner: string,
  id: number,
  patch: Partial<NewTransaction>,
): Promise<{ sets: string[]; values: unknown[] }> {
  if (!('planId' in patch)) return { sets: [], values: [] }
  const cols = ['plan_id = ?', 'installment_index = ?']
  if (patch.planId == null) return { sets: cols, values: [null, null] }
  const link = await resolvePlanLink(
    env,
    owner,
    {
      planId: patch.planId,
      ...(patch.installmentIndex != null ? { installmentIndex: patch.installmentIndex } : {}),
    },
    id,
  )
  return { sets: cols, values: [link!.planId, link!.installmentIndex] }
}
