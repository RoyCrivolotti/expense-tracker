/** The photos of somebody the command removes: whether the named bucket has them, and finishing those a run left. */
import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { heldOf, holdsAnyOf } from './remoteBucket'
import { Stopped, type Run } from './run'

const notThere = (bucket: string) => `Refused: none of their photos that were looked for is in ${bucket}.`

/** Whether the photos are all gone, and if not, what to do about it. Answers the exit code. */
export function photosDone({ using: { fail }, list }: Run): number {
  const left = list.read()
  if (left === null) return 0
  fail(
    `${left.length} photo(s) were not deleted. Run the same command again to finish: it has their names in ${list.path}.`,
  )
  return 2
}

/** Whose photos `keys` are, when they are all one owner's; every name is `<owner>/<transaction>/<file>`. */
function ownerOfAll(keys: string[]): string | null {
  const owners = new Set(keys.map((key) => /^(.+)\/\d+\/[^/]+$/.exec(key)?.[1] ?? null))
  const [owner] = owners
  return owners.size === 1 ? owner : null
}

/**
 * Whether the photos are of nobody any more. A list that was renamed or edited may name somebody who is still there, or
 * a ledger at the old address, which can have no `users` row and still be somebody's.
 */
async function areNobodys(
  { env }: Run,
  keys: string[],
): Promise<boolean> {
  const owner = ownerOfAll(keys)
  if (owner === null || (await createD1UserRepository(env).findByOwner(owner)) !== null) return false
  const ledger = await env.DB.prepare(
    'SELECT 1 AS n FROM transaction_attachments WHERE owner = ? UNION ALL SELECT 1 FROM transactions WHERE owner = ? LIMIT 1',
  )
    .bind(owner, owner)
    .first()
  return ledger === null
}

/** Deletes the photos an earlier run left. The person is gone, so they are in no database, only on the list. */
export async function finishPhotos(
  run: Run,
  keys: string[],
): Promise<number> {
  const { env, list } = run
  const { exec, log, fail } = run.using
  const { database, userId, receipts, apply } = run.request
  log(`Person ${userId} is gone from ${database}. ${keys.length} of their photo file(s) may still be in the bucket.`)
  if (receipts === null || !env.RECEIPTS) {
    fail('Name the bucket with --receipts <bucket>.')
    return 2
  }
  const kept = list.bucket()
  if (kept !== receipts) {
    fail(`Refused: their photos were left in ${kept}, not ${receipts}. Name that bucket with --receipts.`)
    return 2
  }
  if (!(await areNobodys(run, keys))) {
    fail(`Refused: ${list.path} names photos that are not person ${userId}’s.`)
    return 2
  }
  let held: string[]
  try {
    held = heldOf(exec, receipts, keys)
  } catch (error) {
    fail(`${(error as Error).message}. Nothing was deleted, and their names are still in ${list.path}.`)
    return 2
  }
  if (held.length === 0) {
    fail(`${notThere(receipts)} If it is the right bucket they are gone already: delete ${list.path}.`)
    return 2
  }
  if (!apply) {
    log('Nothing deleted. Run again with --apply to delete them.')
    return 1
  }
  await env.RECEIPTS.delete(held)
  if (held.length < keys.length) {
    fail(
      `${keys.length - held.length} of the photo(s) in ${list.path} are not in ${receipts}, and stay on it. If they were ` +
        `deleted already, delete ${list.path}.`,
    )
    return 2
  }
  const code = photosDone(run)
  if (code === 0) log('Their photos are deleted.')
  return code
}

/** Stops the run, before anybody is removed, unless the named bucket was seen to hold some of `photos`. */
export function assertBucketHolds(
  { using: { exec }, request: { database, receipts } }: Run,
  photos: string[],
): void {
  if (photos.length === 0 || receipts === null) return
  let there: boolean
  try {
    there = holdsAnyOf(exec, receipts, photos)
  } catch (error) {
    throw new Stopped(2, `${(error as Error).message}. Nobody was removed.`)
  }
  if (there) return
  throw new Stopped(
    2,
    `${notThere(receipts)} Name the one ${database} keeps them in. If ${database} is a copy of another database, do not ` +
      'name that one’s bucket: its photos are of people who are still there, and would be deleted.',
  )
}
