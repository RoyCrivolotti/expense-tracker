/**
 * A remote R2 bucket through wrangler, as far as the removal of a person needs one. Wrangler has no command that lists a
 * bucket, so the list of the photos' names (`photoList.ts`) stands in for it.
 */
import { wranglerSaid } from '../check-schema-drift.mjs'
import type { Exec } from '../freeMark/remoteD1'
import type { PhotoList } from './photoList'

/** How many photos are looked for. One found is enough; more than one is asked for in case one was lost long ago. */
const LOOKED_FOR = 5

/** What wrangler says for a file that is not there, and for a bucket that does not exist. Anything else is a failure. */
const NOT_THERE = /The specified key does not exist/

const object = (
  exec: Exec,
  args: string[],
) => exec('npx', ['wrangler', 'r2', 'object', ...args])

/** Whether the bucket has the file. Throws what wrangler said when it could not be asked. */
function has(
  exec: Exec,
  bucket: string,
  key: string,
): boolean {
  try {
    object(exec, ['get', `${bucket}/${key}`, '--remote', '--file', '/dev/null'])
    return true
  } catch (error) {
    const said = `${wranglerSaid(error)} ${(error as Error).message}`
    if (NOT_THERE.test(said)) return false
    // Not the error's own message: it repeats the command, and the file's name can start with an address.
    throw new Error(`Could not read ${bucket}${wranglerSaid(error)}`, { cause: error })
  }
}

/**
 * Whether the bucket holds any of the first few of `keys`, before anything is deleted. Deleting a file that is not there
 * is no error to R2, so this is what tells the wrong bucket from the right one. Throws when the bucket could not be read,
 * which says nothing about the photos.
 */
export const holdsAnyOf = (
  exec: Exec,
  bucket: string,
  keys: string[],
): boolean => keys.slice(0, LOOKED_FOR).some((key) => has(exec, bucket, key))

/**
 * Those of `keys` the bucket holds, every one asked for: a bucket that holds copies of some is not the one they were in,
 * and a name deleted from there would leave its photo where nothing names it. Throws as `holdsAnyOf` does.
 */
export const heldOf = (
  exec: Exec,
  bucket: string,
  keys: string[],
): string[] => keys.filter((key) => has(exec, bucket, key))

/** The bucket `name`. It deletes with a command a file, and the files that could not be deleted are left on the list. */
export function remoteBucket(
  exec: Exec,
  name: string,
  list: PhotoList,
): R2Bucket {
  const deletes = (key: string): boolean => {
    try {
      object(exec, ['delete', `${name}/${key}`, '--remote'])
      return true
    } catch {
      return false
    }
  }
  const remove = (asked: string | string[]) => {
    const deleted = new Set([asked].flat().filter(deletes))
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
