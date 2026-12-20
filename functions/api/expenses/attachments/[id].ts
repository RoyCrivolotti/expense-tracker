import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import type { ReceiptContentType } from '#src/domain/data/receiptRules.ts'
import { serveHeaders } from '#src/domain/data/receiptRules.ts'
import { createR2ReceiptStore } from '#functions/_shared/adapters/r2ReceiptStore.ts'
import { mapAppError } from '#functions/_shared/mapAppError.ts'
import { parseNumericId } from '#functions/_shared/params.ts'
import { removeReceipt } from '#functions/_shared/receiptService.ts'
import { error, HttpError, json } from '#functions/_shared/http.ts'

/**
 * Serve the bytes.
 *
 * The client never names an R2 key: it asks for an attachment id, and the key is
 * resolved from the row, scoped by owner. That is the single most important
 * property here — no request can make the server read an object the caller
 * does not own, whatever it puts in the URL.
 *
 * It does not stop a browser from answering for the server: the bytes are cached
 * for a year under the id URL (see `serveHeaders`), so on a browser shared with
 * another account a receipt already opened in it is served from there, without
 * this check. Attachment ids are one sequence for every owner, so anyone can try
 * every id. A session on a computer is the exception: the middleware tells the
 * browser to keep none of its answers.
 */
export const onRequestGet: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const bucket = context.env.RECEIPTS
  if (!bucket) return error(503, 'Receipt storage is not configured')
  const { repo, owner } = context.data
  try {
    const source = await repo.findAttachmentSource(owner, id)
    if (!source) throw new HttpError(404, 'Attachment not found')

    const wantsThumb = new URL(context.request.url).searchParams.get('variant') === 'thumb'
    const key = wantsThumb && source.thumbKey ? source.thumbKey : source.objectKey
    const object = await createR2ReceiptStore(bucket).get(key)
    if (!object) throw new HttpError(404, 'Attachment bytes are missing')

    // A thumbnail is always the JPEG we generated, whatever the original was.
    const contentType = (wantsThumb && source.thumbKey ? 'image/jpeg' : source.contentType) as ReceiptContentType
    const headers = serveHeaders(contentType, source.originalName, object.etag)
    if (context.request.headers.get('if-none-match') === object.etag) {
      return new Response(null, { status: 304, headers })
    }
    return new Response(object.body, { headers })
  } catch (err) {
    mapAppError(err)
  }
}

export const onRequestDelete: PagesFunction<Env, string, ExpensesData> = async (context) => {
  const id = parseNumericId(context.params, 'id')
  const bucket = context.env.RECEIPTS
  if (!bucket) return error(503, 'Receipt storage is not configured')
  const { repo, owner } = context.data
  try {
    await removeReceipt(repo, createR2ReceiptStore(bucket), owner, id)
    return json({ deleted: id })
  } catch (err) {
    mapAppError(err)
  }
}
