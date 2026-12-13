import { insert } from './sqlText'

/**
 * An attachment row needs a key to a stored receipt, and a backup does not have one (the bytes are not in it, and
 * the dataset does not carry the key). The key names nothing in the bucket: the row says a receipt existed, and the
 * viewer finds no file behind it.
 */
export function placeholderKey(
  owner: string,
  id: unknown,
  thumb = false,
): string {
  return `restored/${owner}/${String(id)}${thumb ? '_thumb' : ''}`
}

export function attachmentStatements(
  owner: string,
  r: Record<string, unknown>,
): string[] {
  return [
    insert('transaction_attachments', {
      id: r.id as number,
      owner,
      transaction_id: r.transactionId as number,
      object_key: placeholderKey(owner, r.id),
      thumb_key: r.hasThumb ? placeholderKey(owner, r.id, true) : null,
      content_type: r.contentType as string,
      byte_size: r.byteSize as number,
      width: (r.width ?? null) as number | null,
      height: (r.height ?? null) as number | null,
      original_name: (r.originalName ?? null) as string | null,
      created_at: (r.createdAt ?? null) as string | null,
    }),
  ]
}
