import type { BulkTransactionPatch, NewTransaction } from '#src/data/dataSource.ts'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import { pressed } from '#src/data/press.ts'
import type { ExpenseActions } from '../actions'

/**
 * Record a reimbursement and mark what it covered.
 *
 * Two calls rather than one endpoint, because both already exist and are
 * owner-scoped: create the `refund`, then stamp the rows it settles. If the stamp
 * is refused the refund is deleted again — the same compensating-delete shape
 * `createPlanAndLink` uses. Deleting a refund also clears `settled_by` on every row
 * pointing at it, so a rollback that succeeds undoes a partial stamp too.
 *
 * A stamp that got no answer is not rolled back: it may be on its way still, and would
 * mark the rows as paid by a refund that is gone. The next press sends the same again
 * (`pressed`), which stamps the same rows with the same refund.
 *
 * When the rollback itself fails, nothing can be claimed about what survived; see
 * `reimbursementFailureCopy`.
 *
 * The refund itself carries **no flag**. The rows it settles leave the Flagged
 * card on their own, and a flagged refund would then subtract a second time —
 * the claim would read as over-paid by its own settlement.
 */
/**
 * A settle step that failed after the refund was created. Carries the only fact the
 * caller can act on: whether the compensating delete is *known* to have run.
 */
export class ReimbursementSettleError extends Error {
  readonly rolledBack: boolean
  readonly status: number | undefined

  constructor(
    cause: unknown,
    rolledBack: boolean,
  ) {
    super(cause instanceof Error ? cause.message : 'Could not record the reimbursement')
    this.name = 'ReimbursementSettleError'
    this.rolledBack = rolledBack
    this.status =
      cause !== null && typeof cause === 'object' && typeof (cause as { status?: unknown }).status === 'number'
        ? (cause as { status: number }).status
        : undefined
  }
}

/**
 * What to tell the user, saying only what is known.
 *
 * The client cannot see whether the settle landed — the server stamps rows, then
 * re-reads them, so a rejection can arrive with the write already applied. A clean
 * rollback is the one case where "nothing was recorded" is a fact rather than a guess.
 */
export function reimbursementFailureCopy(error: unknown): string {
  const why = error instanceof Error ? error.message : 'Could not record the reimbursement'
  if (error instanceof ReimbursementSettleError && !error.rolledBack) {
    return `${why}. The payment may still exist. Check Past reports before recording it again.`
  }
  if (error instanceof ReimbursementSettleError && error.status === 409) {
    return `${why}. Nothing was recorded. Some of these may already be settled, so refresh and check before you record it.`
  }
  return `${why}. Nothing was recorded. Try again.`
}

/**
 * The patch a settle applies to the rows it covers: link them to the payment, and
 * clear their flag — a flag is "needs attention", and being paid back is how that
 * resolves. Only reimbursements recorded from now on behave this way; nothing here
 * touches a row a payment already settled before this shipped.
 */
export function buildSettlementPatch(paymentId: number): BulkTransactionPatch {
  return { settledBy: paymentId, flagId: null }
}

/** After a `MaybeSavedError` the caller sends the same `input` object with the same rows again, and nothing else. */
export function recordReimbursement(
  actions: ExpenseActions,
  input: NewTransaction,
  transactionIds: number[],
): Promise<void> {
  return pressed(input, async (press) => {
    const { id } = await press.step('payment', (key) => actions.createTransaction(input, key))
    if (transactionIds.length === 0) return
    try {
      await press.step('lines', () => actions.updateTransactions(transactionIds, buildSettlementPatch(id)))
    } catch (error) {
      if (error instanceof MaybeSavedError) throw error
      let rolledBack = true
      try {
        await actions.deleteTransaction(id)
      } catch (cleanupError) {
        rolledBack = false
        console.error('Failed to roll back an unlinked reimbursement', cleanupError)
      }
      throw new ReimbursementSettleError(error, rolledBack)
    }
  })
}
