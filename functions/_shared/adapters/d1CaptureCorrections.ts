/**
 * Un-teaching what a saved payment taught capture when its ledger row is corrected afterwards
 * (docs/CAPTURE-CORRECTIONS.md). It wraps every edit and delete of ledger rows, single and bulk: the rows' saved
 * payments are read before the write, and once it has succeeded their votes move to what the rows say now.
 *
 * Best effort, as learning from a decision is: the edit has been made whatever happens here, so a failure is logged by
 * its class alone and the request still succeeds. Memory then keeps the old vote, as it did before this existed.
 */
import { correctionChanges, sameSaved, type SavedPayment } from '#src/domain/capture/corrections.ts'
import { MAX_CAPTURE_MERCHANTS, type SavedForMerchant } from '#src/domain/capture/merchants.ts'
import type { Transaction } from '#src/domain/types.ts'
import {
  DROP_EMPTY_MERCHANTS_SQL,
  GIVE_VOTES_SQL,
  SAVED_PAYMENTS_SQL,
  TAKE_VOTES_SQL,
  toSavedPayment,
  type SavedPaymentRow,
} from '../capture/captureCorrectionsSql'
import { EVICT_MERCHANTS_SQL } from '../capture/captureLearningSql'

/** What a row should hold once the write succeeded, or null when it should be gone. */
export type Expected<T> = (
  payment: SavedPayment,
  written: T,
) => SavedForMerchant | null

const failed = (error: unknown) =>
  console.error('capture: un-teaching failed', error instanceof Error ? error.name : 'unknown')

/** The saved payments behind these ledger rows, with the rows as they are now. */
export async function savedPaymentsOf(
  db: D1Database,
  owner: string,
  ids: readonly number[],
): Promise<SavedPayment[]> {
  if (ids.length === 0) return []
  const { results } = await db.prepare(SAVED_PAYMENTS_SQL).bind(owner, JSON.stringify(ids)).all<SavedPaymentRow>()
  return (results ?? []).map(toSavedPayment)
}

/**
 * Moves the votes of the payments `before` to what their rows hold now. A row is un-taught only when it holds what this
 * write left in it (`expected`): one that another request changed in between is left to that request, which read it
 * after this one and moves the votes from there.
 */
async function unteach(
  db: D1Database,
  owner: string,
  before: readonly SavedPayment[],
  expected: (payment: SavedPayment) => SavedForMerchant | null,
): Promise<void> {
  const now = new Map(
    (
      await savedPaymentsOf(
        db,
        owner,
        before.map((p) => p.txnId),
      )
    ).map((p) => [p.txnId, p.row]),
  )
  const changes = before.flatMap((payment) => {
    const want = expected(payment)
    const held = now.get(payment.txnId) ?? null
    const asWritten = want === null || held === null ? want === held : sameSaved(held, want)
    return asWritten ? correctionChanges(payment, want) : []
  })
  if (changes.length === 0) return
  const take = changes.filter((c) => c.by < 0)
  const give = changes.filter((c) => c.by >= 0)
  const keys = JSON.stringify(changes.map(({ key }) => ({ key })))
  await db.batch([
    ...(take.length > 0 ? [db.prepare(TAKE_VOTES_SQL).bind(owner, JSON.stringify(take))] : []),
    ...(give.length > 0 ? [db.prepare(GIVE_VOTES_SQL).bind(owner, JSON.stringify(give))] : []),
    db.prepare(DROP_EMPTY_MERCHANTS_SQL).bind(owner, keys),
    ...(give.some((c) => c.by > 0) ? [db.prepare(EVICT_MERCHANTS_SQL).bind(owner, MAX_CAPTURE_MERCHANTS)] : []),
  ])
}

/**
 * Runs `write` on the ledger rows `ids` and un-teaches what their saved payments taught. The read before it cannot stop
 * the write: when it fails, nothing is un-taught.
 */
export async function withUnteaching<T>(
  db: D1Database,
  owner: string,
  ids: readonly number[],
  write: () => Promise<T>,
  expected: Expected<T>,
): Promise<T> {
  const before = await savedPaymentsOf(db, owner, ids).catch((error: unknown) => {
    failed(error)
    return []
  })
  const written = await write()
  if (before.length > 0) {
    await unteach(db, owner, before, (payment) => expected(payment, written)).catch(failed)
  }
  return written
}

/** A delete: the rows should be gone. */
export const gone: Expected<unknown> = () => null

/** An edit that sent back the row as written. */
export const asReturned: Expected<Pick<Transaction, keyof SavedForMerchant>> = (
  _payment,
  row,
) => ({
  description: row.description,
  amountCents: row.amountCents,
  type: row.type,
  accountId: row.accountId,
  categoryId: row.categoryId,
})

/** An edit that set the same fields on every row: what a vote is cast from, with the patch laid over it. */
export function patched(patch: Partial<SavedForMerchant>): Expected<unknown> {
  return ({ row }) => ({
    description: patch.description ?? row.description,
    amountCents: patch.amountCents ?? row.amountCents,
    type: patch.type ?? row.type,
    accountId: patch.accountId ?? row.accountId,
    categoryId: patch.categoryId === undefined ? row.categoryId : patch.categoryId,
  })
}
