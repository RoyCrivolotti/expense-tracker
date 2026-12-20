/**
 * A remote R2 bucket through wrangler, as far as the removal of a person needs one. Wrangler has no command that lists a
 * bucket, so the list of the photos' names (`photoList.ts`) stands in for it.
 */
import type { Exec } from '../freeMark/remoteD1'
import type { PhotoList } from './photoList'

/** How many photos are looked for. One found is enough; more than one is asked for in case the first was lost long ago. */
const LOOKED_FOR = 5

const works = (
  exec: Exec,
  args: string[],
): boolean => {
  try {
    exec('npx', ['wrangler', 'r2', 'object', ...args])
    return true
  } catch {
    return false
  }
}

/**
 * Whether the bucket holds any of the last of `keys`: the last, because a run that was stopped deleted the first ones.
 * Deleting a file that is not there is no error to R2, so this is what tells the wrong bucket from the right one.
 */
export const holdsAnyOf = (
  exec: Exec,
  bucket: string,
  keys: string[],
): boolean =>
  keys.slice(-LOOKED_FOR).some((key) => works(exec, ['get', `${bucket}/${key}`, '--remote', '--file', '/dev/null']))

/** The bucket `name`. It deletes with a command a file, and the files that could not be deleted are left on the list. */
export function remoteBucket(
  exec: Exec,
  name: string,
  list: PhotoList,
): R2Bucket {
  const remove = (asked: string | string[]) => {
    const deleted = new Set([asked].flat().filter((key) => works(exec, ['delete', `${name}/${key}`, '--remote'])))
    list.write((list.read() ?? []).filter((key) => !deleted.has(key)))
    return Promise.resolve()
  }
  const objects = ({ prefix = '' }: { prefix?: string } = {}) =>
    Promise.resolve({
      objects: (list.read() ?? []).filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      truncated: false,
    })
  return { delete: remove, list: objects } as unknown as R2Bucket
}
