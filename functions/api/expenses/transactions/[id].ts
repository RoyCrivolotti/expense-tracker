import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { NewTransaction } from '#src/domain/data/dataSource.ts'
import { patchTransaction, removeTransaction } from '#src/domain/application/transactionService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { receiptStore } from '#functions/_shared/receiptStoreFactory.ts'
import { deleteWithReceipts } from '#functions/_shared/receiptService.ts'
import { HttpError, json, readJson } from '#functions/_shared/http.ts'
import { parseNumericId } from '#functions/_shared/params.ts'

/** One transaction as the dataset carries it. A row that is not the caller's reads as missing. */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const { repo, owner } = context.data
  const transaction = await repo.getTransaction(owner, id)
  if (!transaction) throw new HttpError(404, 'Transaction not found')
  return json(transaction)
}

export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const patch = await readJson<Partial<NewTransaction>>(context.request)
  const { repo, owner } = context.data
  try {
    return json(await patchTransaction(repo, owner, id, patch))
  } catch (error) {
    mapAppError(error)
  }
}

/** Answers ok for a row that is already gone (or not the caller's) as well: a delete whose answer was lost gets repeated. */
export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const { repo, owner } = context.data
  const id = parseNumericId(context.params, 'id')
  try {
    await deleteWithReceipts(repo, receiptStore(context.env), owner, [id], () => removeTransaction(repo, owner, id))
    return json({ ok: true })
  } catch (error) {
    mapAppError(error)
  }
}
