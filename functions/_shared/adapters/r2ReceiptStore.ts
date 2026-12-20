import type { ReceiptStore } from '#src/domain/ports/receiptStore.ts'

// R2 rejects the whole call above this, not just the excess — and the revoke sweep
// swallows errors, so an unchunked call would delete nothing, silently.
const R2_DELETE_LIMIT = 1000

/** Cloudflare R2 adapter for {@link ReceiptStore}. */
export function createR2ReceiptStore(bucket: R2Bucket): ReceiptStore {
  return {
    put: async (
      key,
      body,
      contentType,
    ) => {
      await bucket.put(key, body, { httpMetadata: { contentType } })
    },
    get: async (key) => {
      const object = await bucket.get(key)
      if (!object) return null
      return { body: object.body, size: object.size, etag: object.httpEtag }
    },
    deleteMany: async (keys) => {
      for (let i = 0; i < keys.length; i += R2_DELETE_LIMIT) {
        await bucket.delete(keys.slice(i, i + R2_DELETE_LIMIT))
      }
    },
    keysUnder: async (prefix) =>
      (await pagesOf(bucket, { prefix })).flatMap(({ objects }) => objects.map(({ key }) => key)),
    owners: async (prefix) =>
      (await pagesOf(bucket, { prefix, delimiter: '/' })).flatMap((page) =>
        page.delimitedPrefixes.map((folder) => folder.slice(0, -1)),
      ),
  }
}

type Page = Awaited<ReturnType<R2Bucket['list']>>

/** Every page of a listing: R2 gives at most 1,000 names at a time. */
async function pagesOf(
  bucket: R2Bucket,
  options: { prefix: string; delimiter?: string },
): Promise<Page[]> {
  const pages: Page[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list(cursor === undefined ? options : { ...options, cursor })
    pages.push(page)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor !== undefined)
  return pages
}
