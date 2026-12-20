import { memoryBackupStore } from '#src/testing/memoryBackupStore.ts'

/** A backup bucket in memory with the surface the backup uses, for running the cron worker whole. */
export function backupBucket() {
  const memory = memoryBackupStore()
  const fake = {
    put: (
      key: string,
      body: string,
    ) => memory.put(key, body),
    get: async (key: string) => {
      const text = await memory.get(key)
      return text === null ? null : { text: () => Promise.resolve(text) }
    },
    list: async () => ({
      objects: (await memory.list()).map((o) => ({ key: o.key, size: o.size })),
      truncated: false,
    }),
    delete: (keys: string | string[]) => memory.deleteMany!(Array.isArray(keys) ? keys : [keys]),
  }
  return { memory, binding: fake as unknown as R2Bucket }
}
