import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { setTransactionLabels } from '#src/domain/application/labelService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { parseNumericId } from '#functions/_shared/params.ts'
import { json, readJson } from '#functions/_shared/http.ts'

/**
 * Replaces a transaction's whole label set. A dedicated route rather than
 * folding into the transaction PATCH: that endpoint's column map is one column
 * per patchable key, and a many-to-many field has no column to map to.
 */
export const onRequestPut: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const transactionId = parseNumericId(context.params, 'id')
  const { labelIds } = await readJson<{ labelIds: unknown }>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await setTransactionLabels(repo, owner, transactionId, labelIds))
  } catch (error) {
    mapAppError(error)
  }
}
