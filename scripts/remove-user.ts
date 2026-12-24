/**
 * Remove a person: everything they saved, their sign-ins, their subscription rows and their photos.
 *
 *   npm run auth:remove-user -- <database> <userId>                              what would be removed; writes nothing
 *   npm run auth:remove-user -- <database> <userId> --receipts <bucket> --apply   remove them
 *
 * `<userId>` is the person's number, `users.id`. `--receipts` names the bucket that database's photos are in, which the
 * database does not say, and is needed when they have any. Two refusals can be passed, each by its own flag:
 * `--even-if-renewing` for someone Apple still charges, `--even-if-carried-over` for a ledger from the old address.
 * Somebody whose free month began needs that database's `FREE_MONTH_NOTE_KEY` in the shell, to note the month under.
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
import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { NoteKeyRefused, noteKey } from '#functions/_shared/auth/freeMonthNotes.ts'
import { RemovalRefused } from '#functions/_shared/auth/removalRefused.ts'
import { removeUser, type RunBatch } from '#functions/_shared/auth/removeUser.ts'
import type { Env } from '#functions/_shared/env.ts'
import { isCarriedOver } from '#src/domain/users.ts'
import { wranglerSaid } from './check-schema-drift.mjs'
import { readOwner } from './demo/cli'
import { remoteD1 } from './freeMark/remoteD1'
import { parseArgs, type Request } from './removeUser/args'
import { find, type Found } from './removeUser/found'
import { assertBucketHolds, finishPhotos, photosDone } from './removeUser/leftPhotos'
import { photoList, type PhotoList } from './removeUser/photoList'
import { remoteBucket } from './removeUser/remoteBucket'
import { Stopped, type Options, type Run } from './removeUser/run'
import { refusal, TELL_THEM } from './removeUser/says'

const ROOT = join(import.meta.dirname, '..')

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
  noteKey: () => process.env.FREE_MONTH_NOTE_KEY,
}

/** The batch, after the script's own checks. They are in here so that `removeUser`'s rules have their say first. */
const runBatch =
  (
    run: Run,
    { user, photos, samePhotos }: Found,
  ): RunBatch =>
  async (statements) => {
    const { evenIfCarriedOver, apply } = run.request
    if (isCarriedOver(user) && !evenIfCarriedOver) {
      throw new Stopped(
        2,
        'Refused: such a ledger can never be started again. Add --even-if-carried-over if that is meant.',
      )
    }
    assertBucketHolds(run, photos)
    if (!apply) {
      const only = 'Only a backup brings a ledger back, without photos.'
      throw new Stopped(1, `Nothing removed. Run again with --apply to remove them. ${only}`)
    }
    run.list.write(photos)
    await run.env.DB.batch([samePhotos, ...statements])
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

/**
 * The key in the shell, held to the one the database's notes are kept under before anything else, for somebody whose
 * month began. The command never records a key: only the site does, so a wrong one typed here cannot become the
 * database's.
 */
async function checkNoteKey(
  env: Env,
  userId: number,
): Promise<void> {
  try {
    await noteKey(env, 'recorded')
  } catch (error) {
    if (!(error instanceof NoteKeyRefused)) throw error
    const short = error.why === 'unset' || error.why === 'short'
    throw new RemovalRefused(userId, short ? 'no-note-key' : 'wrong-note-key')
  }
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
    if (found.user.freeMonthBeganAt !== null) await checkNoteKey(run.env, userId)
    const { failure } = await removeUser(run.env, userId, { way: 'operator', evenIfRenewing }, runBatch(run, found))
    log(`Removed person ${userId} from ${database}.`)
    if (failure) log(`They are gone, though this came back: ${failure.message}`)
  } catch (error) {
    return notRemoved(run, error)
  }
  if (found.renewing.length > 0) log(`Apple still charges them. Send them this:\n\n${TELL_THEM}`)
  return photosDone(run)
}

/** Where the photos of somebody who is gone are, when no list names them. */
const lookFor = (userId: number) =>
  `Without its list, look for them in the bucket in Cloudflare’s dashboard, under u${userId}/ or, for a ledger from the ` +
  'old address, under that address.'

/** The database, and the bucket, operator and note key when this machine has them. */
function envOf(
  using: Required<Options>,
  { database, receipts }: Request,
  list: PhotoList,
): Env {
  const operator = using.operator()
  const noteKey = using.noteKey()
  return {
    DB: remoteD1(using.exec, database),
    ...(operator === undefined ? {} : { OWNER_EMAIL: operator }),
    ...(noteKey === undefined ? {} : { FREE_MONTH_NOTE_KEY: noteKey }),
    ...(receipts === null ? {} : { RECEIPTS: remoteBucket(using.exec, receipts, list) }),
  }
}

/** Does what `argv` asks and answers the exit code. */
export async function main(
  argv: string[],
  options: Options = {},
): Promise<number> {
  const using = { ...DEFAULTS, ...options }
  const { fail } = using
  let request: Request
  try {
    request = parseArgs(argv)
  } catch (error) {
    fail((error as Error).message)
    return 2
  }
  const { database, userId, receipts } = request
  const list = photoList(using.lists, database, userId, receipts)
  const operator = using.operator()
  const env = envOf(using, request, list)
  const run: Run = { using, request, env, list }
  let found: Found | null
  try {
    // An address that is nobody's here, such as the example's, would let the real operator be removed.
    if (operator !== undefined && !(await createD1UserRepository(env).findByOwner(operator))) delete env.OWNER_EMAIL
    found = await find(env, userId)
  } catch (error) {
    fail(`Could not read ${database}${wranglerSaid(error) || `: ${(error as Error).message}`}`)
    return 2
  }
  if (found) return remove(run, found)
  try {
    const keys = list.read()
    if (keys) return await finishPhotos(run, keys)
  } catch (error) {
    fail(`${(error as Error).message}. ${lookFor(userId)}`)
    return 2
  }
  fail(`Refused: there is no person ${userId} in ${database}. They were removed, or the number was never given out.`)
  fail(
    `If the run that removed them said that photos were left, run this again from the checkout it ran in. ${lookFor(userId)}`,
  )
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
