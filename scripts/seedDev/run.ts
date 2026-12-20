/**
 * Copies the operator's own ledger from production to staging. Production is only read, by the statements of `rules.ts`,
 * each of which names the one owner. Writing is the reset's (`demo/reset.ts`), with these rows in place of the made-up
 * ones, so its rules hold here: the target is never production, has every migration, and gets a restore point first.
 *
 * Nothing is saved on this computer: the rows go from wrangler's output to its next command, and wrangler's own log file
 * is off (`demo/wrangler.ts`).
 */
import type { DemoLedger, Row } from '#scripts/demo/model.ts'
import { runReset, type ResetOptions, type ResetResult } from '#scripts/demo/reset.ts'
import { query } from '#scripts/demo/target.ts'
import type { Wrangler } from '#scripts/demo/wrangler.ts'
import { RULES, assertLinked, assertOwn, selectOf, type Rule } from './rules'

export interface SeedOptions extends Omit<
  ResetOptions,
  'build' | 'filling' | 'ownerMayBeNew' | 'saveReceiptKeys' | 'keepOnly'
> {
  /** The database the rows come from. */
  source: string
}

/** The arguments `npm run seed:dev` takes. The person copied is not one of them. */
export const SEED_ARGS = {
  values: ['from', 'database', 'local', 'config'],
  flags: ['replace-all-data'],
} as const

/** The person's rows, table by table, in the order they go in. */
export function readOwnLedger(
  ask: (sql: string) => Row[],
  owner: string,
  rules: Record<string, Rule> = RULES,
): DemoLedger {
  const copied = new Map<string, Row[]>()
  for (const [table, rule] of Object.entries(rules)) {
    const sql = selectOf(table, rule, owner)
    if (sql === null) continue
    const rows = ask(sql)
    assertOwn(table, rows, owner)
    copied.set(table, rows)
  }
  assertLinked(copied)
  return { tables: [...copied].map(([table, rows]) => ({ table, rows })) }
}

/** The two must be at the same migration, or a column of one would be missing from the other halfway through. */
function assertSameSchema(
  source: string[],
  target: string[],
): void {
  const differ = [...source.filter((m) => !target.includes(m)), ...target.filter((m) => !source.includes(m))]
  if (differ.length > 0) {
    throw new Error(`The two databases differ by ${differ.length} migration(s), first ${differ.sort()[0]}`)
  }
}

export function runSeed(
  wrangler: Wrangler,
  { source, ...options }: SeedOptions,
): ResetResult {
  const { owner, database, log } = options
  if (!owner.includes('@')) throw new Error('The owner must be an email address')
  if (source === database) throw new Error(`Both ends of the copy are "${source}"`)
  const ask = (
    from: string,
    sql: string,
  ) => query(wrangler, { ...options, database: from }, sql)
  const migrationsOf = (name: string) => ask(name, 'SELECT name FROM _migrations').map((row) => String(row.name))
  assertSameSchema(migrationsOf(source), migrationsOf(database))

  const ledger = readOwnLedger((sql) => ask(source, sql) as Row[], owner)
  if (ledger.tables.every(({ rows }) => rows.length === 0)) {
    throw new Error(`"${source}" holds nothing of the owner's: check ownerEmail in config/access.json`)
  }
  log(`From ${source}, the rows of one person, the operator:`)
  for (const { table, rows } of ledger.tables) log(`  ${table.padEnd(26)} ${String(rows.length).padStart(8)}`)

  return runReset(wrangler, {
    ...options,
    filling: "the operator's own ledger",
    build: () => ledger,
    ownerMayBeNew: true,
  })
}
