/**
 * A correction to run once, from this branch, which is not merged, for a bank whose notifications start to arrive under
 * a new source word. With `--move` everything a person has under the old word goes to the new one: card links, wordings,
 * messages and daily counts. Without it the card links and wordings are copied, and nothing stored is changed.
 *
 *   npx tsx scripts/copy-capture-word.ts <database> <person> <old word> <new word> --record <file> [--move]
 *
 * As above it prints what it would do and writes nothing. `--apply` does it. `--undo` prints what it would put back, and
 * `--undo --apply` puts it back; pass `--move` again to undo a move. The new word may be given as the phone shows the
 * bank app's name ("SampleCards"): the word the Worker files it under is used, and printed. `--record` names a file
 * outside the repository that keeps the keys of the rows, written before the rows are, which the undo reads.
 * `--local <folder>` uses a local D1 instead: the folder holds its `wrangler.toml` and its data.
 *
 * Exit codes: 0 done, 1 printed only, 2 refused or failed.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isGuardFailure } from '#functions/_shared/batchGuard.ts'
import { sourceWordOf } from '#src/domain/capture/source.ts'
import { wranglerSaid } from './check-schema-drift.mjs'
import {
  Refused,
  applyCopy,
  countsOf,
  describe,
  planCopy,
  undoCopy,
  wordingLine,
  wordingsOf,
  type Ask,
  type Copy,
} from './copyCaptureWord/copy'
import { applyMove, assertUndoable, moveSizes, planMove, undoMove, type Move } from './copyCaptureWord/move'
import { remoteD1, type Exec } from './freeMark/remoteD1'

const ROOT = join(import.meta.dirname, '..')
const USAGE =
  'npx tsx scripts/copy-capture-word.ts <database> <person> <old word> <new word> --record <file> [--move] [--undo] [--apply] [--local <folder>]'

interface Run {
  db: D1Database
  ask: Ask
  record: string
  apply: boolean
  log: (line: string) => void
}

const asText = (done: Copy | Move) => `${JSON.stringify(done, null, 2)}\n`

async function printCounts(
  { db, ask, log }: Run,
  when: string,
): Promise<void> {
  for (const word of [ask.from, ask.to]) log(`${when} "${word}": ${describe(await countsOf(db, ask.person, word))}`)
}

/** Keeps the keys before the rows are written. One left by a run that failed is the same text, or this stops. */
function keepRecord(
  path: string,
  done: Copy | Move,
): void {
  if (!existsSync(path)) writeFileSync(path, asText(done), { flag: 'wx', mode: 0o600 })
  else if (readFileSync(path, 'utf8') !== asText(done))
    throw new Refused(`${path} is the record of another run. Move it away, then run this again.`)
}

/** What a record describes, when it is the run asked about. */
function readRecord<T extends Copy | Move>(
  { record, ask }: Run,
  kind: T['kind'],
): T {
  if (!existsSync(record)) throw new Refused(`There is no record at ${record}, so there is nothing to undo`)
  const done = JSON.parse(readFileSync(record, 'utf8')) as T
  const same = done.kind === kind && done.person === ask.person && done.from === ask.from && done.to === ask.to
  if (!same) throw new Refused(`${record} is the record of another run`)
  return done
}

const sizes = ({ cards, wordings }: Copy) => `${cards.length} card links and ${wordings.length} wordings`

export async function copyWord(run: Run): Promise<number> {
  const { db, ask, record, apply, log } = run
  await printCounts(run, 'Now')
  const copy = await planCopy(db, ask)
  log(`To add under "${ask.to}": ${sizes(copy)}`)
  for (const wording of await wordingsOf(db, ask.person, ask.from)) log(wordingLine(wording))
  if (!apply) {
    log('Nothing written. Add --apply to add them.')
    return 1
  }
  keepRecord(record, copy)
  await applyCopy(db, copy)
  await printCounts(run, 'After')
  log('Added.')
  return 0
}

export async function undoWord(run: Run): Promise<number> {
  const { db, ask, apply, log } = run
  const copy = readRecord<Copy>(run, 'copy')
  await printCounts(run, 'Now')
  log(`To take out of "${ask.to}": ${sizes(copy)}, the ones the copy added`)
  if (!apply) {
    log('Nothing written. Add --apply to take them out.')
    return 1
  }
  await undoCopy(db, copy)
  await printCounts(run, 'After')
  log('Taken out.')
  return 0
}

export async function moveWord(run: Run): Promise<number> {
  const { db, ask, record, apply, log } = run
  await printCounts(run, 'Now')
  const { move, left } = await planMove(db, ask)
  log(`To move from "${ask.from}" to "${ask.to}": ${moveSizes(move)}`)
  for (const wording of await wordingsOf(db, ask.person, ask.from)) log(wordingLine(wording))
  log(
    `Marks to work out again: ${Object.keys(move.marks).length}. Messages that keep their old mark: ${left.messages}, of which ${left.noWording} have no wording`,
  )
  if (!apply) {
    log('Nothing written. Add --apply to move them.')
    return 1
  }
  keepRecord(record, move)
  await applyMove(db, move)
  await printCounts(run, 'After')
  log('Moved.')
  return 0
}

export async function unmoveWord(run: Run): Promise<number> {
  const { db, ask, apply, log } = run
  const move = readRecord<Move>(run, 'move')
  await printCounts(run, 'Now')
  await assertUndoable(db, move)
  log(`To move back from "${ask.to}" to "${ask.from}": ${moveSizes(move)}`)
  if (!apply) {
    log('Nothing written. Add --apply to move them back.')
    return 1
  }
  await undoMove(db, move)
  await printCounts(run, 'After')
  log('Moved back.')
  return 0
}

/** Runs a command. Its failure says what wrangler said and not the command, which holds the person's address. */
function ask(
  command: string,
  args: string[],
): string {
  try {
    return execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string }
    throw Object.assign(new Error(`wrangler failed${wranglerSaid(error)}`), { stdout, stderr })
  }
}

interface Answer {
  meta?: { rows_written?: number }
}

/** What the database says it wrote. A local D1 does not say, which must not read as none written. */
export function rowsWritten(answers: Answer[]): string {
  const said = answers.flatMap((answer) => answer.meta?.rows_written ?? [])
  const complete = answers.length > 0 && said.length === answers.length
  return `rows_written: ${complete ? said.reduce((sum, n) => sum + n, 0) : 'not reported'}`
}

/** wrangler, keeping its answers, so a print-only run can show that it wrote nothing. */
export function wrangler(local: string | undefined): { exec: Exec; answers: Answer[] } {
  const answers: Answer[] = []
  const where = local ? ['--local', '--config', join(local, 'wrangler.toml'), '--persist-to', local] : ['--remote']
  const exec: Exec = (
    command,
    args,
  ) => {
    const placed = args.flatMap((arg) => (arg === '--remote' ? where : [arg]))
    const out = ask(command, placed)
    answers.push(...(JSON.parse(out.slice(out.indexOf('['))) as Answer[]))
    return out
  }
  return { exec, answers }
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      record: { type: 'string' },
      local: { type: 'string' },
      move: { type: 'boolean', default: false },
      undo: { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
    },
  })
  const [database, person, from, name, ...rest] = positionals
  if (!database || !person || !from || !name || rest.length > 0 || !values.record) throw new Refused(USAGE)
  const record = resolve(values.record)
  if (record.startsWith(ROOT + sep)) throw new Refused('The record names a person. Keep it outside the repository.')
  const { exec, answers } = wrangler(values.local)
  const log = (line: string) => process.stdout.write(`${line}\n`)
  const to = sourceWordOf(name)
  if (to === null) throw new Refused(`"${name}" gives no source word`)
  log(`"${name}" is filed as "${to}"`)
  const ask = { person: person.trim().toLowerCase(), from, to }
  const run = { db: remoteD1(exec, database), ask, record, apply: values.apply, log }
  const [go, back] = values.move ? [moveWord, unmoveWord] : [copyWord, undoWord]
  const code = await (values.undo ? back(run) : go(run))
  log(rowsWritten(answers))
  return code
}

/** What to say of a failure, never the command, which holds the person. */
function told(error: unknown): string {
  if (error instanceof Refused) return error.lines.join('\n')
  if (isGuardFailure(error)) return 'Nothing written: the rows changed while this ran. Run it again without --apply.'
  return `Failed: ${error instanceof Error ? error.message.split('\n')[0].slice(0, 300) : 'unknown'}`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error: unknown) => {
      console.error(told(error))
      process.exitCode = 2
    },
  )
}
