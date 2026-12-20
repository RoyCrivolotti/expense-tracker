import type { ReceiptContentType } from '#src/domain/data/receiptRules.ts'
import type { Bytes } from './bytes'
import { cleanJpeg } from './jpeg'
import { cleanPng } from './png'
import { cleanWebp } from './webp'

/**
 * The photo without what a camera or an app writes beside the picture: the place, the time, the device, the owner, small
 * copies of the original. The picture is not decoded, so no pixel changes and 5 MB costs a few milliseconds; what is kept
 * is the orientation and the colour profile, each written anew, since a photo is turned sideways or dulled without them.
 *
 * Null when the container cannot be followed to its end. The caller must refuse the file then, not store it as it came.
 */
export async function cleanPhoto(
  bytes: Uint8Array,
  type: Exclude<ReceiptContentType, 'application/pdf'>,
): Promise<Bytes | null> {
  if (type === 'image/jpeg') return cleanJpeg(bytes)
  return type === 'image/png' ? cleanPng(bytes) : cleanWebp(bytes)
}
