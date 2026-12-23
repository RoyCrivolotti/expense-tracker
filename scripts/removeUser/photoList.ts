/**
 * The names of a person's photos, kept in a file from just before they are removed until the last photo is gone. With
 * their rows deleted nothing else names the photos, and wrangler cannot list a bucket, so without it a run that stopped
 * half way could not be finished. Gitignored: for a ledger from the old address the names start with that address.
 *
 * The file also names the bucket the photos were in. Another bucket can hold copies under the same names, such as a copy
 * of the right one, and finishing there would delete the copies and the list, leaving the real photos named by nothing.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface PhotoList {
  path: string
  /** The names still to be deleted, or null when there is no list. Throws when the file is not a list this wrote. */
  read: () => string[] | null
  /** The bucket the names on the list are in, or null when there is no list. Throws as `read` does. */
  bucket: () => string | null
  /** Keeps `keys`, or no file when there are none. */
  write: (keys: string[]) => void
}

interface Kept {
  bucket: string
  names: string[]
}

/** A list is never written empty, so an empty one was damaged too. */
function keptIn(path: string): Kept {
  let kept: Partial<Kept> | null
  try {
    kept = JSON.parse(readFileSync(path, 'utf8')) as Partial<Kept> | null
  } catch {
    kept = null
  }
  const { bucket, names } = kept ?? {}
  if (
    typeof bucket === 'string' &&
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((name) => typeof name === 'string')
  )
    return { bucket, names }
  throw new Error(`${path} is damaged, so it does not say which photos were left`)
}

/** The list of the photos of person `userId` of `database`, which a run that deletes from `bucket` writes. */
export function photoList(
  directory: string,
  database: string,
  userId: number,
  bucket: string | null,
): PhotoList {
  const path = join(directory, `photos-of-removed-${encodeURIComponent(database)}-${userId}.json`)
  const kept = () => (existsSync(path) ? keptIn(path) : null)
  return {
    path,
    read: () => kept()?.names ?? null,
    bucket: () => kept()?.bucket ?? null,
    write: (keys) => {
      if (keys.length === 0) return rmSync(path, { force: true })
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, JSON.stringify({ bucket, names: keys }))
    },
  }
}
