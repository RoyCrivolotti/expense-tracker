/**
 * Give a person free access, or take it back: the free mark, `users.free_reason`.
 *
 *   npm run entitlement:free -- <database> <userId> --reason <word>            what giving it would change; writes nothing
 *   npm run entitlement:free -- <database> <userId> --remove                   what taking it back would change; writes nothing
 *   npm run entitlement:free -- <database> <userId> (--reason <word> | --remove) --apply     write it
 *
 * `<userId>` is the person's number, `users.id`. Exit codes, as in scripts/migrate.mjs: 0 nothing to do (or written), 1 a
 * change is waiting for --apply, 2 refused, the arguments are wrong, or the database could not be read or written.
 *
 * With the mark goes `users.not_entitled_since`, the date the 90 days before removal count from. Giving the mark clears
 * it. Taking the mark back sets it to now, whatever it held and however long ago a subscription ended, because the mark
 * is what gave access until now; it stays clear when a subscription still gives access. The person is read with the
 * server's own reads, and `decideEntitlement` says whether a subscription gives access, so script and site cannot differ.
 */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createD1UserRepository } from '#functions/_shared/adapters/d1UserRepository.ts'
import { wranglerSaid } from './check-schema-drift.mjs'
import { parseArgs, type Request } from './freeMark/args'
import { ledgerSize, planFor, shown, updateSql } from './freeMark/plan'
import { remoteD1, runSql, type Exec } from './freeMark/remoteD1'

const ROOT = join(import.meta.dirname, '..')

/** Writes the plan and says what the row then held, as the database answered it. */
function write(
  { exec, log, fail }: Required<Options>,
  { database, userId }: Request,
  sql: string,
): number {
  let rows
  try {
    rows = runSql(exec, database, sql)
  } catch (error) {
    fail(`The write to ${database} failed${wranglerSaid(error)}`)
    fail('Run this again without --apply to see whether it was made.')
    return 2
  }
  if (rows.length !== 1) {
    fail(`Nothing written: person ${userId} changed after being read. Run this again.`)
    return 2
  }
  const [row] = rows as { free_reason: string | null; not_entitled_since: string | null }[]
  const written = { freeReason: row.free_reason, notEntitledSince: row.not_entitled_since }
  log(`Written to ${database}, person ${userId}: ${shown(written)}`)
  return 0
}

interface Options {
  exec?: Exec
  log?: (line: string) => void
  fail?: (line: string) => void
  now?: () => Date
}

const DEFAULTS: Required<Options> = {
  exec: (
    command,
    args,
  ) => execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
  log: (line) => process.stdout.write(`${line}\n`),
  fail: (line) => console.error(line),
  now: () => new Date(),
}

/** Does what `argv` asks and answers the exit code. */
export async function main(
  argv: string[],
  options: Options = {},
): Promise<number> {
  const using = { ...DEFAULTS, ...options }
  const { log, fail } = using
  let request
  try {
    request = parseArgs(argv)
  } catch (error) {
    fail((error as Error).message)
    return 2
  }
  const { database, userId, reason, apply } = request
  const db = remoteD1(using.exec, database)
  // Taken before the first read, so nothing that happens after it goes unnoticed by the write.
  const readAt = using.now()
  let user
  let size
  let plan
  try {
    user = await createD1UserRepository({ DB: db }).findUser(userId)
    if (!user) {
      fail(
        `Refused: there is no person ${userId} in ${database}. They were removed, or the number was never given out.`,
      )
      return 2
    }
    size = await ledgerSize(db, user)
    plan = await planFor(db, user, reason, readAt)
  } catch (error) {
    fail(`Could not read ${database}${wranglerSaid(error) || `: ${(error as Error).message}`}`)
    return 2
  }

  log(`Person ${userId} in ${database}, here since ${user.createdAt}. Their ledger: ${size}.`)
  if (plan.kind !== 'change') {
    ;(plan.kind === 'refused' ? fail : log)(plan.why)
    return plan.kind === 'refused' ? 2 : 0
  }
  log(`  now:    ${shown(user)}`)
  log(`  change: ${shown(plan.to)}`)
  log(`  ${plan.effect}`)
  if (!apply) {
    log('Nothing written. Run again with --apply to write it.')
    return 1
  }
  return write(using, request, updateSql(user, plan.to, readAt))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
