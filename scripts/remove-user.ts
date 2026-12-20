/**
 * Remove a person: everything they saved, their sign-ins, their subscription rows and their photos.
 *
 *   npm run auth:remove-user -- <database> <userId>                              what would be removed; writes nothing
 *   npm run auth:remove-user -- <database> <userId> --receipts <bucket> --apply   remove them
 *
 * `<userId>` is the person's number, `users.id`. `--receipts` names the bucket that database's photos are in, which the
 * database does not say, and is needed when they have any. Two refusals can be passed, each by its own flag:
 * `--even-if-renewing` for someone Apple still charges, `--even-if-carried-over` for a ledger from the old address.
 *
 * Exit codes, as in scripts/migrate.mjs: 0 removed, photos included, 1 a removal is waiting for --apply, 2 refused, the
 * arguments are wrong, the database could not be read or written, or photos are left. Then the same command again
 * finishes the photos, whose names are kept in `.tmp/` until the last is gone. The rules are `removeUser`'s own: without
 * --apply it is run as far as the batch, which is then not sent. Prints no address.
 */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isGuardFailure } from '#functions/_shared/batchGuard.ts'
import { RemovalRefused } from '#functions/_shared/auth/removalRefused.ts'
import { removeUser, type RunBatch } from '#functions/_shared/auth/removeUser.ts'
import type { Env } from '#functions/_shared/env.ts'
import { isCarriedOver } from '#src/domain/users.ts'
import { wranglerSaid } from './check-schema-drift.mjs'
import { readOwner } from './demo/cli'
import { remoteD1, type Exec } from './freeMark/remoteD1'
import { parseArgs, type Request } from './removeUser/args'
import { find, type Found } from './removeUser/found'
import { photoList, type PhotoList } from './removeUser/photoList'
import { holdsAnyOf, remoteBucket } from './removeUser/remoteBucket'
import { refusal, TELL_THEM } from './removeUser/says'

const ROOT = join(import.meta.dirname, '..')

interface Options {
  exec?: Exec
  log?: (line: string) => void
  fail?: (line: string) => void
  /** The operator's address, or undefined when it is not set up here. */
  operator?: () => string | undefined
  /** Where the names of the photos are kept while they are being deleted. */
  lists?: string
}

/** Enough for the names of any ledger's photos, which is far over Node's own limit of 1 MiB. */
const MAX_OUTPUT = 256 * 1024 * 1024

const DEFAULTS: Required<Options> = {
  exec: (
    command,
    args,
  ) =>
    execFileSync(command, args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_OUTPUT,
    }),
  log: (line) => process.stdout.write(`${line}\n`),
  fail: (line) => console.error(line),
  operator: () => {
    try {
      return readOwner({})
    } catch {
      return undefined
    }
  },
  lists: join(ROOT, '.tmp'),
}

/** Stops a run just before its batch, with every rule of `removeUser` passed. */
class Stopped extends Error {
  readonly code: 1 | 2
  constructor(
    code: 1 | 2,
    message: string,
  ) {
    super(message)
    this.code = code
  }
}

/** What one run works with. */
interface Run {
  using: Required<Options>
  request: Request
  env: Env
  list: PhotoList
}

const notThere = (bucket: string) => `Refused: none of their photos that were looked for is in ${bucket}.`

/** Whether the photos are all gone, and if not, what to do about it. Answers the exit code. */
function photosDone({ using: { fail }, list }: Run): number {
  const left = list.read()
  if (left === null) return 0
  fail(
    `${left.length} photo(s) were not deleted. Run the same command again to finish: it has their names in ${list.path}.`,
  )
  return 2
}

/** Deletes the photos an earlier run left. The person is gone, so they are in no database, only on the list. */
async function finishPhotos(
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
  if (!holdsAnyOf(exec, receipts, keys)) {
    fail(`${notThere(receipts)} If it is the right bucket they are gone already: delete ${list.path}.`)
    return 2
  }
  if (!apply) {
    log('Nothing deleted. Run again with --apply to delete them.')
    return 1
  }
  await env.RECEIPTS.delete(keys)
  const code = photosDone(run)
  if (code === 0) log('Their photos are deleted.')
  return code
}

/** The batch, after the script's own checks. They are in here so that `removeUser`'s rules have their say first. */
const runBatch =
  (
    { using: { exec }, request: { receipts, evenIfCarriedOver, apply }, env, list }: Run,
    { user, photos, samePhotos }: Found,
  ): RunBatch =>
  async (statements) => {
    if (isCarriedOver(user) && !evenIfCarriedOver) {
      throw new Stopped(
        2,
        'Refused: such a ledger can never be started again. Add --even-if-carried-over if that is meant.',
      )
    }
    if (photos.length > 0 && receipts !== null && !holdsAnyOf(exec, receipts, photos)) {
      throw new Stopped(2, `${notThere(receipts)} Name the bucket they are in.`)
    }
    if (!apply) {
      const only = 'Only a backup brings a ledger back, without photos.'
      throw new Stopped(1, `Nothing removed. Run again with --apply to remove them. ${only}`)
    }
    list.write(photos)
    await env.DB.batch([samePhotos, ...statements])
  }

/** Says why nobody was removed, and answers the exit code. */
function notRemoved(
  { using: { log, fail }, request, list }: Run,
  error: unknown,
): number {
  const { database, userId, apply } = request
  if (error instanceof Stopped) {
    ;(error.code === 1 ? log : fail)(error.message)
    return error.code
  }
  // The person is still there, so a list this run wrote is of photos that have their rows.
  const stillThere = isGuardFailure(error) || (error instanceof RemovalRefused && error.why !== 'gone')
  if (apply && stillThere) list.write([])
  if (error instanceof RemovalRefused) {
    for (const line of refusal(error, request)) fail(line)
    return 2
  }
  if (isGuardFailure(error)) {
    fail('Nothing removed: a photo of theirs was saved or deleted while this ran. Run it again.')
    return 2
  }
  fail(`Removing person ${userId} from ${database} failed: ${(error as Error).message}`)
  fail('Run this again without --apply to see whether they are still there.')
  return 2
}

/** Runs the removal, or what comes before its batch, and answers the exit code. */
async function remove(
  run: Run,
  found: Found,
): Promise<number> {
  const { log } = run.using
  const { database, userId, evenIfRenewing } = run.request
  log(`Person ${userId} in ${database}, here since ${found.user.createdAt}.`)
  log(`  They have ${found.size}, ${found.photos.length} photo file(s).`)
  if (isCarriedOver(found.user)) {
    log('  Their ledger is from the old address. Whether they may enter there is not changed: revoke them there.')
  }
  try {
    const { failure } = await removeUser(run.env, userId, { way: 'operator', evenIfRenewing }, runBatch(run, found))
    log(`Removed person ${userId} from ${database}.`)
    if (failure) log(`They are gone, though this came back: ${failure.message}`)
  } catch (error) {
    return notRemoved(run, error)
  }
  if (found.renewing.length > 0) log(`Apple still charges them. Send them this:\n\n${TELL_THEM}`)
  return photosDone(run)
}

/** Does what `argv` asks and answers the exit code. */
export async function main(
  argv: string[],
  options: Options = {},
): Promise<number> {
  const using = { ...DEFAULTS, ...options }
  const { exec, fail } = using
  let request: Request
  try {
    request = parseArgs(argv)
  } catch (error) {
    fail((error as Error).message)
    return 2
  }
  const { database, userId, receipts } = request
  const list = photoList(using.lists, database, userId)
  const operator = using.operator()
  const env: Env = {
    DB: remoteD1(exec, database),
    ...(operator === undefined ? {} : { OWNER_EMAIL: operator }),
    ...(receipts === null ? {} : { RECEIPTS: remoteBucket(exec, receipts, list) }),
  }
  const run: Run = { using, request, env, list }
  let found: Found | null
  try {
    found = await find(env, userId)
  } catch (error) {
    fail(`Could not read ${database}${wranglerSaid(error) || `: ${(error as Error).message}`}`)
    return 2
  }
  if (found) return remove(run, found)
  const keys = list.read()
  if (keys) return finishPhotos(run, keys)
  fail(`Refused: there is no person ${userId} in ${database}. They were removed, or the number was never given out.`)
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
