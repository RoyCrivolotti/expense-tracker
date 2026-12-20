/**
 * The names of a person's photos, kept in a file from just before they are removed until the last photo is gone. With
 * their rows deleted nothing else names the photos, and wrangler cannot list a bucket, so without it a run that stopped
 * half way could not be finished. Gitignored: for a ledger from the old address the names start with that address.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface PhotoList {
  path: string
  /** The names still to be deleted, or null when there is no list. Throws when the file is not a list this wrote. */
  read: () => string[] | null
  /** Keeps `keys`, or no file when there are none. */
  write: (keys: string[]) => void
}

/** A list is never written empty, so an empty one was damaged too. */
function namesIn(path: string): string[] {
  let names: unknown
  try {
    names = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    names = null
  }
  if (Array.isArray(names) && names.length > 0 && names.every((name) => typeof name === 'string')) return names
  throw new Error(`${path} is damaged, so it does not say which photos were left`)
}

export function photoList(
  directory: string,
  database: string,
  userId: number,
): PhotoList {
  const path = join(directory, `photos-of-removed-${encodeURIComponent(database)}-${userId}.json`)
  return {
    path,
    read: () => (existsSync(path) ? namesIn(path) : null),
    write: (keys) => {
      if (keys.length === 0) return rmSync(path, { force: true })
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, JSON.stringify(keys))
    },
  }
}
