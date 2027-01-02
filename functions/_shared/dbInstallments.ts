import type { NewInstallmentPlan } from '#src/domain/data/dataSource.ts'
import { askedForPlan } from '#src/domain/data/savedRequest.ts'
import type { InstallmentPlan } from '#src/domain/types.ts'
import type { Env } from './env'
import { HttpError } from './http'
import { assertOwnedAccount, assertOwnedCategory } from './ownership'
import { toInstallmentPlan, type InstallmentPlanRow } from './planningRows'
import { findSaved, keyUnusedGuard, saveOnce, storedKeyOf } from './requestKeys'

type ColumnMap = Record<keyof NewInstallmentPlan, string>

const PLAN_COLUMNS: ColumnMap = {
  description: 'description',
  totalCount: 'total_count',
  amountCents: 'amount_cents',
  accountId: 'account_id',
  categoryId: 'category_id',
  type: 'type',
  anchorBudgetMonth: 'anchor_budget_month',
  startInstallmentIndex: 'start_installment_index',
  dueDayOfMonth: 'due_day_of_month',
  active: 'active',
}

function coerce(
  key: keyof NewInstallmentPlan,
  value: unknown,
): unknown {
  if (key === 'active') return value ? 1 : 0
  return value ?? null
}

/** `requestKey` is what the plan keeps of its request's key; the column is named only when there is one. */
export function insertPlanStatement(
  env: Env,
  owner: string,
  input: NewInstallmentPlan,
  requestKey?: string,
): D1PreparedStatement {
  const [column, mark, key] = requestKey === undefined ? ['', '', []] : [', request_key', ', ?', [requestKey]]
  return env.DB.prepare(
    `INSERT INTO installment_plans
       (owner, description, total_count, amount_cents, account_id, category_id, type,
        anchor_budget_month, start_installment_index, due_day_of_month, active${column})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${mark}) RETURNING *`,
  ).bind(
    owner,
    input.description,
    input.totalCount,
    input.amountCents,
    input.accountId,
    input.categoryId,
    input.type,
    input.anchorBudgetMonth,
    input.startInstallmentIndex,
    input.dueDayOfMonth ?? null,
    input.active ? 1 : 0,
    ...key,
  )
}

const planFrom = (row: InstallmentPlanRow | null | undefined): InstallmentPlan => {
  if (!row) throw new HttpError(500, 'Installment plan insert failed')
  return toInstallmentPlan(row)
}

export async function createInstallmentPlan(
  env: Env,
  owner: string,
  input: NewInstallmentPlan,
): Promise<InstallmentPlan> {
  await assertOwnedAccount(env, owner, input.accountId)
  await assertOwnedCategory(env, owner, input.categoryId)
  return planFrom(await insertPlanStatement(env, owner, input).first<InstallmentPlanRow>())
}

/** Saves the plan the first time `key` is seen, and answers every later sending of the request with that plan. */
export async function createInstallmentPlanOnce(
  env: Env,
  owner: string,
  input: NewInstallmentPlan,
  key: string,
): Promise<InstallmentPlan> {
  const stored = await storedKeyOf(key, askedForPlan(input))
  return saveOnce({
    find: () => findSaved(env.DB, 'installment_plans', owner, key, stored),
    read: async ([id]) =>
      planFrom(
        await env.DB.prepare('SELECT * FROM installment_plans WHERE id = ? AND owner = ?')
          .bind(id, owner)
          .first<InstallmentPlanRow>(),
      ),
    save: async () => {
      await assertOwnedAccount(env, owner, input.accountId)
      await assertOwnedCategory(env, owner, input.categoryId)
      const [, inserted] = await env.DB.batch<InstallmentPlanRow>([
        keyUnusedGuard(env.DB, 'installment_plans', owner, key),
        insertPlanStatement(env, owner, input, `${stored}:0`),
      ])
      return planFrom(inserted?.results[0])
    },
    saveWithoutKey: () => createInstallmentPlan(env, owner, input),
  })
}

export async function updateInstallmentPlan(
  env: Env,
  owner: string,
  id: number,
  patch: Partial<NewInstallmentPlan>,
): Promise<InstallmentPlan> {
  const keys = (Object.keys(patch) as (keyof NewInstallmentPlan)[]).filter((k) => Object.hasOwn(PLAN_COLUMNS, k))
  if (keys.length === 0) throw new HttpError(400, 'Empty patch')
  if (patch.accountId != null) await assertOwnedAccount(env, owner, patch.accountId)
  if (patch.categoryId != null) await assertOwnedCategory(env, owner, patch.categoryId)
  const sets = keys.map((k) => `${PLAN_COLUMNS[k]} = ?`).concat("updated_at = datetime('now')")
  const values = keys.map((k) => coerce(k, patch[k]))
  const row = await env.DB.prepare(
    `UPDATE installment_plans SET ${sets.join(', ')} WHERE id = ? AND owner = ? RETURNING *`,
  )
    .bind(...values, id, owner)
    .first<InstallmentPlanRow>()
  if (!row) throw new HttpError(404, 'Installment plan not found')
  return toInstallmentPlan(row)
}

export async function deleteInstallmentPlan(
  env: Env,
  owner: string,
  id: number,
): Promise<void> {
  // No FK on transactions.plan_id (see migration 0009), so unlink first to avoid
  // leaving transactions pointing at a deleted plan. One batch, because the halves
  // are only correct together: run apart, a failed delete leaves the plan alive with
  // every payment already unlinked from it, and the next installment recomputes its
  // index from MAX(installment_index) as though nothing had ever been paid.
  const [, deleted] = await env.DB.batch([
    env.DB.prepare(
      'UPDATE transactions SET plan_id = NULL, installment_index = NULL WHERE plan_id = ? AND owner = ?',
    ).bind(id, owner),
    env.DB.prepare('DELETE FROM installment_plans WHERE id = ? AND owner = ?').bind(id, owner),
  ])
  if ((deleted?.meta.changes ?? 0) === 0) throw new HttpError(404, 'Installment plan not found')
}
