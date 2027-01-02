import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { descriptionNorm } from './descriptionNorm'
import type { Env } from './env'
import { OF_KEY, ofKey } from './requestKeys'

/**
 * Gives the person's payment the row the server filled in for it. A plan on a deferred card gets its due payments from
 * the next read of the ledger (`dbInstallmentBackfill.ts`), and the page reads as soon as the plan is made, so the
 * payment the plan was made with may be there, from the plan's own figures, before the person's own arrives. That row
 * and theirs are one payment. Only an app opened before the two were one request sends them so
 * (`dbPaymentWithPlan.ts`).
 *
 * Only under the key that made the plan, which is the same press of Add. In any other plan the payment is a second one
 * with a number already taken, and is refused. `label` is what gives the key's rows their flag's label, in the same
 * batch. Returns the row's id, or null when there is none to take over.
 */
export async function takeOverInstalment(
  env: Env,
  owner: string,
  input: NewTransaction,
  key: string,
  requestKey: string,
  label: D1PreparedStatement[],
): Promise<number | null> {
  if (input.planId == null || input.installmentIndex == null) return null
  const takeOver = env.DB.prepare(
    `UPDATE transactions
     SET date = ?, description = ?, description_norm = ?, account_id = ?, category_id = ?, type = ?, amount_cents = ?,
         cancelled = ?, notes = ?, flag_id = ?, request_key = ?, updated_at = datetime('now')
     WHERE owner = ? AND plan_id = ? AND installment_index = ? AND budget_month = ? AND request_key IS NULL
       AND EXISTS (SELECT 1 FROM installment_plans WHERE id = ? AND ${OF_KEY})
     RETURNING id`,
  ).bind(
    input.date,
    input.description,
    descriptionNorm(input.description),
    input.accountId,
    input.categoryId,
    input.type,
    input.amountCents,
    input.cancelled ? 1 : 0,
    input.notes ?? null,
    input.flagId ?? null,
    requestKey,
    owner,
    input.planId,
    input.installmentIndex,
    input.budgetMonth,
    input.planId,
    ...ofKey(owner, key),
  )
  const [taken] = await env.DB.batch<{ id: number }>([takeOver, ...label])
  return taken?.results[0]?.id ?? null
}
