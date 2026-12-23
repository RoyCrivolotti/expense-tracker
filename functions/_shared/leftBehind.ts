/**
 * The daily check for what a removed person left behind (docs/BACKUPS.md, "What the same run clears"). A removal is one
 * batch, but a request let in just before it can write just after it, and no rule of the database ties an owner's rows
 * to a person. Such a row would stay for good, and have an almost empty backup written for it every day. A photo the
 * bucket would not delete stays the same way, named by no row.
 *
 * It looks only under numbers that were given to somebody (`u<number>`) and have no `users` row now. A number is never
 * given twice, so nobody can come back to one. Never under an address: a ledger at the old address may have no `users`
 * row and be somebody's all the same.
 *
 * Deleting on the word of a missing row is only as safe as the table it is missing from. So a database with nobody in it
 * stops the run, and so does finding more than a few late requests could have written: either says that something else
 * is wrong, which is for a person to look at. One decision covers rows and photos, and a run that stops deletes neither:
 * the rows are in that night's backup, the photos in none. The cron run then shows as failed.
 */
import type { ReceiptStore } from '#src/domain/ports/receiptStore.ts'
import { LEDGER_TABLES, NUMBERED_TABLES } from './auth/personTables'
import { photosInBucket } from './auth/removedPhotos'
import { guardSql, isGuardFailure } from './batchGuard'
import type { Env } from './env'
import { receiptStore } from './receiptStoreFactory'

/** The most one run deletes. One request writes 1,000 rows at most. */
export const MAX_ROWS = 5_000
export const MAX_PEOPLE = 20

/** A place to look, and what it holds for person `id`. */
interface Place {
  table: string
  column: string
  holds: (id: number) => number | string
}

const PLACES: readonly Place[] = [
  ...LEDGER_TABLES.map((table) => ({ table, column: 'owner', holds: (id: number) => `u${id}` })),
  ...NUMBERED_TABLES,
]

/** The rows one place holds of the people looked for: how many, and whose. */
interface Counted {
  place: Place
  n: number
  people: number[]
}

/**
 * The numbers given to somebody who is no longer there. Both reads are one transaction, so the number of somebody who
 * signs up meanwhile is above the highest one read here, and never among these.
 */
async function removedNumbers(db: D1Database): Promise<number[]> {
  const [given, people] = await db.batch<{ n: number }>([
    db.prepare("SELECT seq AS n FROM sqlite_sequence WHERE name = 'users'"),
    db.prepare('SELECT id AS n FROM users'),
  ])
  const highest = Number(given?.results[0]?.n ?? 0)
  const there = new Set(people?.results.map(({ n }) => n))
  if (highest > 0 && there.size === 0)
    throw new Error('left behind: the database has no people at all; nothing deleted')
  const removed: number[] = []
  for (let id = 1; id <= highest; id += 1) if (!there.has(id)) removed.push(id)
  return removed
}

// `json_each` takes any number of keys in one value, where D1 allows 100 values a statement.
const IN_KEYS = 'IN (SELECT value FROM json_each(?))'
const keysOf = (
  { holds }: Place,
  people: readonly number[],
) => JSON.stringify(people.map(holds))

async function countRows(
  db: D1Database,
  removed: number[],
): Promise<Counted[]> {
  const counted = await db.batch<{ key: number | string; n: number }>(
    PLACES.map((place) =>
      db
        .prepare(
          `SELECT ${place.column} AS key, COUNT(*) AS n FROM ${place.table} WHERE ${place.column} ${IN_KEYS} GROUP BY ${place.column}`,
        )
        .bind(keysOf(place, removed)),
    ),
  )
  return PLACES.flatMap((place, i) => {
    const rows = counted[i]?.results ?? []
    if (rows.length === 0) return []
    const keys = new Set(rows.map(({ key }) => key))
    // From the reads, since what D1 reports as changed counts the rows its triggers wrote as well.
    const n = rows.reduce((sum, row) => sum + row.n, 0)
    return [{ place, n, people: removed.filter((id) => keys.has(place.holds(id))) }]
  })
}

/**
 * Deletes the rows counted, and only them: the batch is undone if any of these people is back, or a place holds other
 * than the number counted, which a request writing meanwhile would make it.
 */
async function deleteRows(
  db: D1Database,
  people: number[],
  counted: Counted[],
): Promise<void> {
  const sameCount = counted.map(
    ({ place }) => `(SELECT COUNT(*) FROM ${place.table} WHERE ${place.column} ${IN_KEYS}) = ?`,
  )
  const guard = db
    .prepare(guardSql([`NOT EXISTS (SELECT 1 FROM users WHERE id ${IN_KEYS})`, ...sameCount].join(' AND ')))
    .bind(JSON.stringify(people), ...counted.flatMap(({ place, n }) => [keysOf(place, people), n]))
  const deletes = counted.map(({ place }) =>
    db.prepare(`DELETE FROM ${place.table} WHERE ${place.column} ${IN_KEYS}`).bind(keysOf(place, people)),
  )
  try {
    await db.batch([guard, ...deletes])
  } catch (error) {
    if (!isGuardFailure(error)) throw error
    throw new Error(
      'left behind: the rows changed while they were counted. Nothing deleted; the next run counts again',
      {
        cause: error,
      },
    )
  }
}

const NUMBERED_OWNER = /^u([1-9]\d*)$/

/** The removed people who have a folder in the bucket. */
async function withPhotos(
  store: ReceiptStore,
  removed: number[],
): Promise<number[]> {
  const gone = new Set(removed)
  const numbers = (await store.owners('u')).flatMap((owner) => NUMBERED_OWNER.exec(owner)?.[1] ?? [])
  return numbers.map(Number).filter((id) => gone.has(id))
}

/** The photos of each of `people` who has any. */
async function photosOf(
  store: ReceiptStore,
  people: number[],
): Promise<Map<number, string[]>> {
  const photos = new Map<number, string[]>()
  for (const id of people) {
    const keys = await photosInBucket(store, `u${id}`)
    if (keys.length > 0) photos.set(id, keys)
  }
  return photos
}

const theirNumbers = (people: Iterable<number>) => [...new Set(people)].sort((a, b) => a - b).join(', ')

/**
 * Deletes the rows and photos of people who are gone, rows first, and returns the line to log: which tables, how many,
 * and whose by number. Everything is counted before anything is deleted, so a limit passed deletes nothing at all.
 */
export async function clearWhatNobodyLeft(env: Env): Promise<string> {
  const store = receiptStore(env)
  const unlooked = store ? '' : '; RECEIPTS binding not configured — photos not looked for'
  const removed = await removedNumbers(env.DB)
  if (removed.length === 0) return `left behind: nobody was ever removed${unlooked}`
  const counted = await countRows(env.DB, removed)
  // Their photos, not their folders: `u5/` is also where an address such as `u5/x@example.com` keeps its own, and would
  // bring number 5 nearer the limit every night with nothing of theirs there. Listing deletes nothing, so a bucket that
  // cannot be listed stops the run before anything goes.
  const photos = store ? await photosOf(store, await withPhotos(store, removed)) : new Map<number, string[]>()
  const people = new Set([...counted.flatMap(({ people: theirs }) => theirs), ...photos.keys()])
  const total = counted.reduce((sum, { n }) => sum + n, 0)
  if (people.size > MAX_PEOPLE || total > MAX_ROWS) {
    throw new Error(
      `left behind: found ${total} row(s) and photos of ${people.size} people, and no more than ${MAX_ROWS} rows ` +
        `of ${MAX_PEOPLE} people can be what a removal left. Nothing deleted. ` +
        'See "What the same run clears" in docs/BACKUPS.md',
    )
  }
  const said: string[] = []
  if (counted.length > 0) {
    await deleteRows(env.DB, [...people], counted)
    const line = counted.map(({ place, n }) => `${place.table} ${n}`).join(', ')
    said.push(
      `deleted rows of removed person ${theirNumbers(counted.flatMap(({ people: theirs }) => theirs))} (${line})`,
    )
  }
  if (store && photos.size > 0) {
    const keys = [...photos.values()].flat()
    await store.deleteMany(keys)
    said.push(`deleted ${keys.length} photo file(s) of removed person ${theirNumbers(photos.keys())}`)
  }
  return `left behind: ${said.length > 0 ? said.join('; ') : 'nothing'}${unlooked}`
}
