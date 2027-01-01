/** The UPDATE of one transaction, for an edit alone and for one that is a part of a larger batch. */
import type { Env } from './env'
import { descriptionNormSets } from './descriptionNorm'
import { HttpError } from './http'
import { COLUMN, patchValue, type PatchableTxnKey, type TxnPatch } from './dbTransactionPatch'
import { settleGuard } from './dbWriteGuards'
import { monthFull, roomForOneSql } from './monthRoom'

/**
 * An edit that sets a month moves the row only when it is in another month, and only then needs room there. A row
 * already in the month passes whatever the month holds, so an oversized month can still be edited.
 */
function moveGuard(
  owner: string,
  month: string | undefined,
): { clause: string; values: (string | number)[] } {
  if (month == null) return { clause: '', values: [] }
  const room = roomForOneSql(owner, month)
  return { clause: ` AND (budget_month = ? OR ${room.sql})`, values: [month, ...room.params] }
}

/**
 * The guards and a missing row all return zero rows. Tell them apart rather than reporting "not found" for a row the
 * caller can see.
 */
export async function whyNotUpdated(
  env: Env,
  owner: string,
  id: number,
  patch: TxnPatch,
): Promise<HttpError> {
  const current = await env.DB.prepare('SELECT budget_month, settled_by FROM transactions WHERE id = ? AND owner = ?')
    .bind(id, owner)
    .first<{ budget_month: string; settled_by: number | null }>()
  if (!current) return new HttpError(404, 'Transaction not found')
  const settledElsewhere = new HttpError(409, 'Transaction is already settled by another reimbursement')
  if (patch.settledBy != null && current.settled_by != null && current.settled_by !== patch.settledBy) {
    return settledElsewhere
  }
  if (patch.budgetMonth != null && current.budget_month !== patch.budgetMonth) return monthFull(patch.budgetMonth)
  return patch.settledBy != null ? settledElsewhere : new HttpError(404, 'Transaction not found')
}

/**
 * The edit of one row, with what `link` sets of its plan. It edits none, and returns no row, when there is no such row
 * or one of the guards does not hold (`whyNotUpdated`).
 */
export function updateRowStatement(
  env: Env,
  owner: string,
  id: number,
  patch: TxnPatch,
  link: { sets: string[]; values: unknown[] },
): D1PreparedStatement {
  const keys = patchableKeys(patch)
  const norm = descriptionNormSets(keys, patch)
  const sets = keys.map((k) => `${COLUMN[k]} = ?`).concat(norm.sets, link.sets, "updated_at = datetime('now')")
  const values = keys.map((k) => patchValue(k, patch[k])).concat(norm.values, link.values)
  const guard = settleGuard(patch.settledBy)
  const move = moveGuard(owner, patch.budgetMonth)
  return env.DB.prepare(
    `UPDATE transactions SET ${sets.join(', ')} WHERE id = ? AND owner = ?${guard.clause}${move.clause} RETURNING *`,
  ).bind(...values, id, owner, ...guard.values, ...move.values)
}

export const patchableKeys = (patch: TxnPatch) =>
  (Object.keys(patch) as PatchableTxnKey[]).filter((k) => Object.hasOwn(COLUMN, k))
