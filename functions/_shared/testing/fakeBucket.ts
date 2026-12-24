/** A minimal R2 stand-in with the surface the receipt adapter uses. */
export function fakeBucket(): R2Bucket {
  const objects = new Map<string, Uint8Array>()
  return {
    put: (
      key: string,
      body: ArrayBuffer,
    ) => {
      objects.set(key, new Uint8Array(body))
      return Promise.resolve()
    },
    get: (key: string) => {
      const stored = objects.get(key)
      if (!stored) return Promise.resolve(null)
      const body = new ReadableStream({
        start(c) {
          c.enqueue(stored)
          c.close()
        },
      })
      return Promise.resolve({ body, size: stored.length, httpEtag: `"${key}"` })
    },
    head: (key: string) => {
      const stored = objects.get(key)
      return Promise.resolve(stored ? { size: stored.length, httpEtag: `"${key}"` } : null)
    },
    // One page, without folders: enough for a person's photos to be found when they are removed.
    list: ({ prefix = '' }: { prefix?: string } = {}) =>
      Promise.resolve({
        objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
        delimitedPrefixes: [],
        truncated: false,
      }),
    delete: (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key)
      return Promise.resolve()
    },
  } as unknown as R2Bucket
}
