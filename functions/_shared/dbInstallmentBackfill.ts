/**
 * Auto-create a deferred (credit card) installment plan's due transactions.
 *
 * A credit-card installment's monthly charge is a silent, deterministic certainty
 * from the day the plan is created — nothing the app learns by waiting for a user
 * to click "+". A debit-card installment is the opposite: logging it is the only
 * signal the app ever gets that the money actually left the account, so those
 * plans are deliberately left untouched here and stay manual.
 *
 * Runs lazily from loadDataset on every load, so it self-heals if the app isn't
 * opened for months — every missing month is created in one pass, oldest first. A
 * payment that was deleted or cancelled is not missing: the plan keeps the number of the
 * one (`createdThrough`), and the other is still on it.
 */
import type { Env } from './env'
import type { InstallmentPlan, StoredTransaction } from '#src/domain/types.ts'
import { nextToCreate, type InstallmentSuggestion } from '#src/domain/engine/installments.ts'
import { monthsBetweenBudget } from '#src/domain/engine/dates.ts'
import { maybeCompletePlan } from './dbPlanLink'
import { bumpRevision, serverBudgetMonth } from './dbRevision'
import { descriptionNorm } from './descriptionNorm'
import { IN_ID_LIST, idList } from './sqlIdList'
import { roomForOneSql } from './monthRoom'
import { toStoredTxn, type TxnRow } from './rows'
import { toInstallmentPlan, type InstallmentPlanRow } from './planningRows'

/**
 * Insert one backfilled installment, atomically no-oping if it already exists.
 *
 * Deliberately not `insertTransaction` from dbTransactionWrite.ts: that path's duplicate
 * pre-check is check-then-throw, not atomic with the insert, and it must keep
 * throwing a real 400 for a genuine accidental duplicate from the manual "+"
 * flow — weakening that for a backfill race isn't worth the risk. `ON CONFLICT
 * DO NOTHING` is the same idiom this file's sibling already uses for
 * setStatementPaid/setCashActual, and closes the race atomically.
 *
 * Nor does it insert into a month already at the row bound (`monthRoom.ts`). It is never refused for that: it
 * returns null as for a row that exists, so the read that ran it still succeeds.
 *
 * Nor for a plan that was deleted or completed since this read looked, or that had this payment deleted: a read under way
 * at that moment would otherwise put the payment back, with no plan behind it when it was the only one.
 *
 * Skips re-validating account/category ownership: an installment plan's
 * account_id/category_id can never dangle or belong to another owner —
 * deleteAccount/deleteCategory (dbAccounts.ts, dbCategories.ts) always either
 * block the delete while any installment_plans row references them, or
 * reassign the plan's column in the same batch.
 */
async function insertBackfillRow(
  env: Env,
  owner: string,
  suggestion: InstallmentSuggestion,
): Promise<TxnRow | null> {
  const room = roomForOneSql(owner, suggestion.budgetMonth)
  return env.DB.prepare(
    `INSERT INTO transactions
       (owner, date, budget_month, description, description_norm, account_id, category_id, type, amount_cents, cancelled, plan_id, installment_index)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ? WHERE ${room.sql}
       AND EXISTS (SELECT 1 FROM installment_plans
                   WHERE id = ? AND owner = ? AND active = 1 AND COALESCE(created_through, 0) < ?)
     ON CONFLICT(owner, plan_id, installment_index)
       WHERE plan_id IS NOT NULL AND installment_index IS NOT NULL
     DO NOTHING
     RETURNING *`,
  )
    .bind(
      owner,
      suggestion.predictedDate,
      suggestion.budgetMonth,
      suggestion.description,
      descriptionNorm(suggestion.description),
      suggestion.accountId,
      suggestion.categoryId,
      suggestion.type,
      suggestion.amountCents,
      suggestion.planId,
      suggestion.installmentIndex,
      ...room.params,
      suggestion.planId,
      owner,
      suggestion.installmentIndex,
    )
    .first<TxnRow>()
}

async function backfillPlan(
  env: Env,
  owner: string,
  plan: InstallmentPlan,
  initialTxns: StoredTransaction[],
  currentBudgetMonth: string,
  wrote: { any: boolean },
): Promise<void> {
  let txns = initialTxns
  let inserted = false
  let suggestion = nextToCreate(plan, txns)
  while (suggestion && monthsBetweenBudget(suggestion.budgetMonth, currentBudgetMonth) >= 0) {
    const row = await insertBackfillRow(env, owner, suggestion)
    // Another request already backfilled this index or ended the plan, or the month is full: that month cannot take the
    // row without becoming one the app cannot open. The read goes on, and a later read adds it once the month has room.
    if (!row) break
    txns = [...txns, toStoredTxn(row)]
    inserted = true
    wrote.any = true
    suggestion = nextToCreate(plan, txns)
  }
  if (inserted) await maybeCompletePlan(env, owner, plan.id)
}

export async function backfillInstallments(
  env: Env,
  owner: string,
): Promise<void> {
  const { results: planRows } = await env.DB.prepare(
    `SELECT p.* FROM installment_plans p
     JOIN accounts a ON a.id = p.account_id AND a.owner = p.owner
     WHERE p.owner = ? AND p.active = 1 AND a.settlement = 'deferred'`,
  )
    .bind(owner)
    .all<InstallmentPlanRow>()
  const plans = (planRows ?? []).map(toInstallmentPlan)
  if (plans.length === 0) return

  const { results: txnRows } = await env.DB.prepare(
    `SELECT * FROM transactions WHERE owner = ? AND plan_id ${IN_ID_LIST}`,
  )
    .bind(owner, idList(plans.map((p) => p.id)))
    .all<TxnRow>()
  const txnsByPlan = new Map<number, StoredTransaction[]>()
  for (const row of txnRows ?? []) {
    const stored = toStoredTxn(row)
    if (stored.planId == null) continue
    const list = txnsByPlan.get(stored.planId) ?? []
    list.push(stored)
    txnsByPlan.set(stored.planId, list)
  }

  // Budget month, not calendar month — an owner with a rollover day past the
  // 1st (settings.budgetRolloverDay) can already be in next month's budget
  // while the calendar still reads this month. Using the raw calendar month
  // here would leave a plan's next installment stuck until the calendar
  // catches up, days or weeks after the rest of the app (and a manual "+")
  // would already treat it as due.
  const settingsRow = await env.DB.prepare('SELECT budget_rollover_day FROM settings WHERE owner = ?')
    .bind(owner)
    .first<{ budget_rollover_day: number | null }>()
  // Server clock (UTC), not the user's local one — right at a day boundary
  // this can disagree with the user's calendar by up to a day. Matches existing
  // ad hoc `new Date()` usage elsewhere in functions/ (backupService.ts,
  // accessService.ts); not worth a shared clock for a personal expense tracker.
  const currentBudgetMonth = serverBudgetMonth(settingsRow?.budget_rollover_day)

  // `wrote` outlives a plan that fails halfway: its earlier rows are in the table and the revision has
  // to move for them even though the plan did not finish.
  const wrote = { any: false }
  for (const plan of plans) {
    try {
      await backfillPlan(env, owner, plan, txnsByPlan.get(plan.id) ?? [], currentBudgetMonth, wrote)
    } catch (err) {
      console.error('installment backfill failed for plan', plan.id, err)
    }
  }
  // This is the one write that happens on a GET. Anyone holding the previous revision has a dataset
  // without these rows.
  if (wrote.any) await bumpRevision(env.DB, owner)
}

/**
 * `backfillInstallments` for a read: a failure is logged and the read goes on without the rows that
 * were not inserted, rather than failing a request that only wanted to look.
 */
export async function backfillForRead(
  env: Env,
  owner: string,
): Promise<void> {
  await backfillInstallments(env, owner).catch((err) => {
    console.error('installment backfill failed', err)
  })
}
