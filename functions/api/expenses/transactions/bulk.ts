import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import {
  bulkCreateTransactions,
  bulkDeleteTransactions,
  bulkUpdateTransactions,
} from '#src/domain/application/transactionService.ts'
import {
  bulkUpdateTransactionsByFilter,
  isFilterBody,
  parseBulkFilterEdit,
} from '#src/domain/application/bulkEditService.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { assertRevisionUnchanged } from '#functions/_shared/revisionPrecondition.ts'
import { receiptStore } from '#functions/_shared/receiptStoreFactory.ts'
import { deleteWithReceipts } from '#functions/_shared/receiptService.ts'
import { BULK_CREATE_BODY_BYTES, HttpError, json, readJson } from '#functions/_shared/http.ts'
import { REQUEST_KEY_HEADER, readRequestKey } from '#src/domain/data/requestKey.ts'
import { parseDeleteTransactionIds } from '#src/domain/data/transactionIds.ts'

interface BulkDeleteBody {
  ids: unknown
}

interface BulkCreateBody {
  transactions: unknown
}

export const onRequestPost: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<BulkCreateBody>(context.request, BULK_CREATE_BODY_BYTES)
  const { repo, owner } = context.data
  try {
    const key = readRequestKey(context.request.headers)
    if (key === null) throw new HttpError(400, `Invalid ${REQUEST_KEY_HEADER}`)
    return json(await bulkCreateTransactions(repo, owner, body.transactions, key), 201)
  } catch (error) {
    mapAppError(error)
  }
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<BulkDeleteBody>(context.request)
  const { repo, owner } = context.data
  try {
    // Refuse a bad request before anything is read or removed; the receipt files go only after the rows have.
    const ids = parseDeleteTransactionIds(body.ids)
    return json(
      await deleteWithReceipts(repo, receiptStore(context.env), owner, ids, () =>
        bulkDeleteTransactions(repo, owner, ids),
      ),
    )
  } catch (error) {
    mapAppError(error)
  }
}

interface BulkUpdateBody {
  ids: unknown
  patch: unknown
}

/**
 * Two forms. `{ ids, patch }` edits the rows named (up to 500) and answers `{ updated, transactions }`.
 * `{ filter, expectedCount, expectedRevision, patch }` edits the rows a filter matches and answers
 * `{ updated }`; the rows are not sent back, because a filter can match up to `MAX_FILTER_EDIT_ROWS` of them and the
 * caller reads back the ones it shows.
 *
 * The filter is a `TxnFilter` as JSON, validated by the function the paged reads use. `expectedCount` and
 * `expectedRevision` are what the user was shown: `count` and `revision` of `GET /transactions/summary` for that
 * filter. The edit is refused with a 400 for an invalid body, filter or patch, an `expectedCount` over
 * `MAX_FILTER_EDIT_ROWS`, a filter that matches more rows than that, a patch that names another owner's account,
 * category, flag or payment, or a type change that would leave a withdrawal on an expense. It is refused with a
 * 409 if anything was written to the ledger since that revision (any write moves it, so an edit in another tab
 * counts), if the filter now matches another number of rows, if a row is settled by another payment, or if a row
 * changed in the moment between checking and writing. A refused request still moves the revision, as every write
 * request does, so look again before retrying. Edit only; a delete never takes a filter.
 */
export const onRequestPatch: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const body = await readJson<BulkUpdateBody>(context.request)
  const { repo, owner } = context.data
  try {
    if (isFilterBody(body)) {
      const edit = parseBulkFilterEdit(body)
      assertRevisionUnchanged(context.data, edit.expectedRevision)
      return json(await bulkUpdateTransactionsByFilter(repo, owner, edit))
    }
    return json(await bulkUpdateTransactions(repo, owner, body.ids, body.patch))
  } catch (error) {
    mapAppError(error)
  }
}
