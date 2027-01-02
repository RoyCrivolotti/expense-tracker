/**
 * A rehearsal of `copy-capture-word.ts --move` on the staging database, with a made-up person, to see that a remote D1
 * undoes a whole command when one statement of it fails. Run by hand from this branch, which is not merged.
 *
 *   npx tsx scripts/rehearse-capture-move.ts <database>
 *
 * As above it reads, says what it would do and writes nothing. `--apply` runs it: made-up rows go in; the move is sent
 * with a failure after its sixth statement, which is the last that changes a row; then a whole move and its undo; then
 * every made-up row comes out, whatever happened before. `--remove` with `--apply` does only that last step, for a run that
 * was cut short. `--local <folder>` uses a local D1, as `copy-capture-word.ts` does.
 *
 * Exit codes: 0 all as expected, 1 printed only, 2 refused, or something was not as expected.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isGuardFailure } from '#functions/_shared/batchGuard.ts'
import { moveWord, rowsWritten, unmoveWord, wrangler } from './copy-capture-word'
import { Refused, countsOf, describe } from './copyCaptureWord/copy'
import { bank, type Row } from './copyCaptureWord/madeUpBanks'
import { MOVED_TABLES, moveStatements, planMove } from './copyCaptureWord/move'
import { remoteD1 } from './freeMark/remoteD1'

const STAGING = 'roy-expenses-dev'
/** No address has this form, so it is nobody's. */
export const NOBODY = 'rehearsal-not-a-person'
const ASK = { person: NOBODY, from: 'rehearsal-old', to: 'rehearsal-new' }
const TABLES = [...MOVED_TABLES, 'recommendations'] as const
/** The statement that changes the messages: the four tables have been changed when it is done. */
const LAST_CHANGE = 6

type Log = (line: string) => void

const rowsIn = async (
  db: D1Database,
  table: string,
) => (await db.prepare(`SELECT * FROM ${table} WHERE owner = ? ORDER BY rowid`).bind(NOBODY).all<Row>()).results

/** Every made-up row, in a few letters that two moments can be compared by. */
async function fingerprint(db: D1Database): Promise<string> {
  const hash = createHash('sha256')
  for (const table of TABLES) hash.update(JSON.stringify([table, await rowsIn(db, table)]))
  return hash.digest('hex').slice(0, 12)
}

const COUNT = (
  table: string,
  sign: '=' | '<>',
) => `SELECT COUNT(*) FROM ${table} WHERE owner ${sign} ?`

/** How many rows there are in each table that are the made-up person's (`=`) or everybody else's (`<>`). */
async function census(
  db: D1Database,
  sign: '=' | '<>',
): Promise<string> {
  const row = await db
    .prepare(`SELECT ${TABLES.map((t) => `(${COUNT(t, sign)}) AS ${t}`).join(', ')}`)
    .bind(...TABLES.map(() => NOBODY))
    .first<Record<string, number>>()
  return Object.entries(row!)
    .map(([table, n]) => `${table} ${n}`)
    .join(', ')
}
const NONE = TABLES.map((table) => `${table} 0`).join(', ')

async function putIn(db: D1Database): Promise<void> {
  const rows: Array<[string, Row]> = []
  await bank((table, row) => rows.push([table, row]), NOBODY, ASK.from, 9)
  await db.batch(
    rows.map(([table, row]) => {
      const columns = Object.keys(row)
      const sql = `INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map(() => '?').join()})`
      return db.prepare(sql).bind(...Object.values(row))
    }),
  )
}

async function takeOut(
  db: D1Database,
  log: Log,
): Promise<boolean> {
  await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM ${table} WHERE owner = ?`).bind(NOBODY)))
  const left = await census(db, '=')
  log(`Made-up rows left: ${left}`)
  return left === NONE
}

/**
 * Sends the move with its own first check repeated after the sixth statement. That check wants the new word empty, so it
 * fails there only because the rows are already changed: a failure shows that there was something to undo.
 */
async function cutShort(db: D1Database): Promise<string> {
  const statements = moveStatements(db, (await planMove(db, ASK)).move)
  try {
    await db.batch(statements.toSpliced(LAST_CHANGE, 0, statements[0]))
    return 'it did not fail'
  } catch (error) {
    return isGuardFailure(error) ? 'failed as meant' : `failed otherwise: ${(error as Error).message}`
  }
}

/** The steps between the rows going in and coming out. Answers whether each was as expected. */
async function rehearse(
  db: D1Database,
  log: Log,
): Promise<boolean> {
  const said: boolean[] = []
  const check = (
    what: string,
    ok: boolean,
  ) => {
    said.push(ok)
    log(`${ok ? 'OK   ' : 'WRONG'} ${what}`)
  }
  const counts = async () => {
    for (const word of [ASK.from, ASK.to]) log(`  "${word}": ${describe(await countsOf(db, NOBODY, word))}`)
  }
  const folder = mkdtempSync(join(tmpdir(), 'rehearsal-'))
  const run = {
    db,
    ask: ASK,
    record: join(folder, 'record.json'),
    apply: true,
    log: (line: string) => log(`  ${line}`),
  }
  try {
    const start = await fingerprint(db)
    log(`Made-up rows are in (${start}).`)
    await counts()
    check(`a failure after statement ${LAST_CHANGE}: ${await cutShort(db)}`, (await fingerprint(db)) === start)
    await counts()
    check('a whole move', (await moveWord(run)) === 0 && (await fingerprint(db)) !== start)
    check(
      'its undo: every made-up row as at the start',
      (await unmoveWord(run)) === 0 && (await fingerprint(db)) === start,
    )
  } catch (error) {
    check(`stopped: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown'}`, false)
  } finally {
    rmSync(folder, { recursive: true })
  }
  return said.every(Boolean)
}

export async function rehearsal(
  db: D1Database,
  { apply, remove }: { apply: boolean; remove: boolean },
  log: Log,
): Promise<number> {
  const mine = await census(db, '=')
  const others = await census(db, '<>')
  log(`Made-up rows now: ${mine}`)
  log(`Everybody else's rows now: ${others}`)
  if (!apply) {
    log('Nothing written. Add --apply to run it.')
    return 1
  }
  if (remove) return (await takeOut(db, log)) ? 0 : 2
  if (mine !== NONE) throw new Refused('Rows of an earlier rehearsal are there. Take them out first: --remove --apply')
  let good = false
  try {
    await putIn(db)
    good = await rehearse(db, log)
  } finally {
    good = (await takeOut(db, log)) && good
  }
  const same = (await census(db, '<>')) === others
  log(
    `Everybody else's rows: ${same ? 'as many as before' : 'not as many as before. Did somebody use this database meanwhile?'}`,
  )
  log(good ? 'GOOD: a failed command undoes all of it.' : 'NOT GOOD: do not run the move. Read the lines marked WRONG.')
  return good ? 0 : 2
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      local: { type: 'string' },
      apply: { type: 'boolean', default: false },
      remove: { type: 'boolean', default: false },
    },
  })
  const [database = ''] = positionals
  if (!values.local && database !== STAGING) throw new Refused(`This runs on ${STAGING} and on a local D1 only`)
  const { exec, answers } = wrangler(values.local)
  const log = (line: string) => void process.stdout.write(`${line}\n`)
  const code = await rehearsal(remoteD1(exec, database), values, log)
  log(rowsWritten(answers))
  return code
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message.slice(0, 500) : 'unknown')
      process.exitCode = 2
    },
  )
}
