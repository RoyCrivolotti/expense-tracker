import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { listTransactions } from '#src/domain/application/transactionQueryService.ts'
import { json } from '#functions/_shared/http.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { parseTransactionQuery } from '#functions/_shared/transactionQueryParams.ts'

/**
 * Keyset pages of the owner's transactions: `?limit=&cursor=` plus the filter fields. Not cached, and not allowed
 * to be: a page follows every write, and nothing here lets a cache tell that one has happened.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { repo, owner } = context.data
  try {
    const { filter, limit, cursor } = parseTransactionQuery(new URL(context.request.url))
    const response = json(await listTransactions(repo, owner, { filter, limit, cursor }))
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    mapAppError(error)
  }
}
