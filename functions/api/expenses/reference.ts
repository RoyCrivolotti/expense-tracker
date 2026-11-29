import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { backfillForRead } from '#functions/_shared/dbInstallmentBackfill.ts'
import { singleParams } from '#functions/_shared/ledgerPartParams.ts'
import { servePart } from '#functions/_shared/ledgerPartResponse.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'

/**
 * The reference tables, the pinned rows and what the ledger holds (docs/API.md). It
 * runs the installment backfill when the browser's copy is not current, as `GET /api/expenses` does,
 * and fails the same way: a backfill that throws is logged and the read goes on.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { repo, owner } = context.data
  try {
    singleParams(new URL(context.request.url), [])
    return await servePart({
      db: context.env.DB,
      owner,
      request: context.request,
      part: 'reference',
      beforeRead: () => backfillForRead(context.env, owner),
      read: () => repo.readLedgerReference(owner),
    })
  } catch (error) {
    mapAppError(error)
  }
}
