/**
 * Replaces every person's data in the staging database with the demo ledger. Without `--replace-all-data` it only
 * reads: it checks the target, lists what each table holds and stops. See docs/OPS.md, "Resetting staging to demo
 * data".
 *
 * The rules, each checked before anything is written:
 *  - the target is never production, by name or by id, and remotely it must be the database `config/dev.json`
 *    names, with Cloudflare agreeing about its id;
 *  - the target has had every migration in `migrations/` (this never runs one);
 *  - every table it has is either emptied or kept by `sql.ts`, so a table added later is not skipped by accident.
 *
 * The owner's email comes from the caller and is never printed.
 */
import type { DevConfig } from '#scripts/scaling/guard.ts'
import { buildDemoLedger, type DemoLedger } from './ledger'
import type { Wrangler } from './wrangler'
import {
  assertMigrated,
  assertOwnerAllowed,
  checkTarget,
  counts,
  parseWranglerJson,
  query,
  tablesOf,
  where,
} from './target'
import { EMPTIED_TABLES, KEPT_TABLES, batches, deleteStatements, seedStatements, unclassifiedTables } from './sql'

export type { Wrangler } from './wrangler'
export { parseWranglerJson } from './target'

export interface ResetOptions {
  database: string
  /** Absent: the database on Cloudflare. Present: a local D1 under this directory, with this wrangler config. */
  local?: { persistTo: string; config: string }
  owner: string
  today: string
  replace: boolean
  /** Migration names as `_migrations` records them, from the repository. */
  migrations: readonly string[]
  /** Remote only. */
  dev?: DevConfig
  productionIds: readonly string[]
  log: (line: string) => void
  /**
   * Keeps the R2 keys of the receipt rows about to be deleted, which are the only list of those files, and says
   * where. Called before the first write, only when there are any.
   */
  saveReceiptKeys: (keys: string[]) => string
  /** Swappable for tests; the real one is `buildDemoLedger`. */
  build?: (
    owner: string,
    today: string,
  ) => DemoLedger
}

export interface ResetResult {
  before: Record<string, number>
  after?: Record<string, number>
  bookmark?: string
  statements?: number
  batches?: number
}

/** The arguments `npm run reset:staging-demo` takes. Anything else is refused, so a typo cannot fall to a default. */
export const RESET_ARGS = {
  values: ['database', 'local', 'config', 'today'],
  flags: ['replace-all-data'],
} as const

function describe(
  log: ResetOptions['log'],
  before: Record<string, number>,
): void {
  const line = (t: string) => `  ${t.padEnd(26)} ${String(before[t] ?? 0).padStart(8)}`
  log('Emptied (every row, every person):')
  for (const t of EMPTIED_TABLES) if (t in before) log(line(t))
  log('Kept as they are:')
  for (const t of KEPT_TABLES) if (t in before) log(line(t))
}

function takeBookmark(
  wrangler: Wrangler,
  options: ResetOptions,
): string | undefined {
  if (options.local) return undefined
  const info = parseWranglerJson(wrangler(['d1', 'time-travel', 'info', options.database, '--json'])) as {
    bookmark?: string
  }
  if (!info.bookmark) throw new Error('Cloudflare gave no Time Travel bookmark; not writing without a restore point')
  return info.bookmark
}

export function runReset(
  wrangler: Wrangler,
  options: ResetOptions,
): ResetResult {
  const { log } = options
  const id = checkTarget(wrangler, options)
  const tables = tablesOf(wrangler, options)
  const unknown = unclassifiedTables(tables)
  if (unknown.length > 0) {
    throw new Error(
      `No rule for table(s) ${unknown.join(', ')}: add each to EMPTIED_TABLES or KEPT_TABLES in scripts/demo/sql.ts`,
    )
  }
  assertMigrated(wrangler, options, tables)
  assertOwnerAllowed(wrangler, options)
  const before = counts(wrangler, options, tables)
  log(`Database: ${options.database}${id ? `, id ${id} as Cloudflare reports it` : ' (local)'}`)
  describe(log, before)
  const receipts = before.transaction_attachments ?? 0
  if (receipts > 0) {
    log(`${receipts} receipt row(s) go, and the files they name stay in R2.`)
    log('Their keys are saved before the first write: see docs/OPS.md, "Receipt files left behind".')
  }

  if (!options.replace) {
    log('Nothing written. Add --replace-all-data to replace the emptied tables with the demo ledger.')
    return { before }
  }

  const build =
    options.build ??
    ((
      owner: string,
      today: string,
    ) => buildDemoLedger({ owner, today }))
  const ledger = build(options.owner, options.today)
  const bookmark = takeBookmark(wrangler, options)
  if (receipts > 0) {
    const keys = query(wrangler, options, 'SELECT object_key, thumb_key FROM transaction_attachments')
      .flatMap((r) => [r.object_key, r.thumb_key])
      .filter((k): k is string => typeof k === 'string' && k.length > 0)
    log(`Receipt keys saved to ${options.saveReceiptKeys(keys)}`)
  }
  if (bookmark) {
    log(`Restore point: ${bookmark}`)
    log(`To undo: npx wrangler d1 time-travel restore ${options.database} --bookmark=${bookmark}`)
  }

  const statements = [...deleteStatements(tables), ...seedStatements(ledger)]
  const groups = batches(statements)
  groups.forEach((group, i) => {
    wrangler(['d1', 'execute', options.database, ...where(options), '--json', '--command', group.join(';\n')])
    log(`Batch ${i + 1}/${groups.length} done (${group.length} statements)`)
  })

  const after = counts(wrangler, options, tables)
  log('After:')
  for (const t of [...EMPTIED_TABLES, ...KEPT_TABLES])
    if (t in after) log(`  ${t.padEnd(26)} ${String(after[t]).padStart(8)}`)
  return { before, after, bookmark, statements: statements.length, batches: groups.length }
}
