/**
 * The photos of somebody being removed (`removeUser.ts`). Their keys are read before the batch that deletes the rows
 * naming them, and the photos themselves go after it. The bucket is listed then too: a photo saved between the two has
 * lost its row with the batch, and so has every photo when the first try never got this far.
 */
import type { ReceiptStore } from '#src/domain/ports/receiptStore.ts'
import { ownerAttachmentKeys } from '../dbAttachments'
import type { Env } from '../env'
import { receiptStore } from '../receiptStoreFactory'

/** The keys of the owner's photos. Every key starts with its owner (`receiptKeys.ts`); one that does not is not theirs. */
export async function photosOf(
  env: Env,
  owner: string,
): Promise<string[]> {
  return (await ownerAttachmentKeys(env, owner)).filter((key) => key.startsWith(`${owner}/`))
}

/**
 * What the bucket holds under the owner. An address may have a slash in it, so `u7/` is also the start of every key of
 * `u7/x@example.com`: only `<owner>/<transaction>/<file>` is the owner's own.
 */
export async function photosInBucket(
  store: ReceiptStore,
  owner: string,
): Promise<string[]> {
  const prefix = `${owner}/`
  return (await store.keysUnder(prefix)).filter((key) => /^\d+\/[^/]+$/.test(key.slice(prefix.length)))
}

/**
 * Deletes every photo of `owner`: the ones in `named`, whose rows are gone, and any other in the bucket. Never throws.
 * Answers how many may still be there, or null when that cannot be said. `who` names them in the log.
 */
export async function deletePhotos(
  env: Env,
  owner: string,
  who: string,
  named: string[],
): Promise<number | null> {
  const store = receiptStore(env)
  if (!store) return named.length === 0 ? 0 : photosStay(who, named.length, 'RECEIPTS is not bound')
  let unlisted: unknown = null
  const listed = await photosInBucket(store, owner).catch((error: unknown) => {
    unlisted = error
    return []
  })
  const photos = [...new Set([...named, ...listed])]
  try {
    await store.deleteMany(photos)
  } catch (error) {
    return photosStay(who, photos.length, error)
  }
  return unlisted === null ? 0 : photosStay(who, null, unlisted)
}

/** Logs that photos may still be in the bucket, `count` of them or an unknown number, and answers `count`. */
export function photosStay(
  who: string,
  count: number | null,
  error: unknown,
): number | null {
  const reason = error instanceof Error ? error.message : String(error)
  console.warn(
    `removal: ${count ?? 'an unknown number of'} receipt object(s) of ${who} may not be deleted (${reason}). ` +
      'See "Receipt storage" in docs/DEPLOYMENT.md.',
  )
  return count
}
