/**
 * The reset's reads: what the target is, what it holds, and the checks that run before anything is written. Every
 * query here only reads.
 */
import { assertNotProduction, assertSafeTarget } from '#scripts/scaling/guard.ts'
import type { ResetOptions } from './reset'
import { isHostTable } from './sql'
import type { Wrangler } from './wrangler'

/** The JSON wrangler prints, from the first bracket on: it can put a banner or a warning before it. */
export function parseWranglerJson(stdout: string): unknown {
  const start = stdout.search(/[[{]/)
  if (start < 0) throw new Error('wrangler printed no JSON')
  return JSON.parse(stdout.slice(start)) as unknown
}

function resultsOf(stdout: string): Record<string, unknown>[] {
  const parsed = parseWranglerJson(stdout)
  const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed
  const results = (first as { results?: unknown } | undefined)?.results
  if (!Array.isArray(results)) throw new Error('wrangler did not return query results')
  return results as Record<string, unknown>[]
}

export function where(options: Pick<ResetOptions, 'local'>): string[] {
  return options.local
    ? ['--local', '--persist-to', options.local.persistTo, '--config', options.local.config]
    : ['--remote']
}

export function query(
  wrangler: Wrangler,
  options: Pick<ResetOptions, 'database' | 'local'>,
  sql: string,
): Record<string, unknown>[] {
  return resultsOf(wrangler(['d1', 'execute', options.database, ...where(options), '--json', '--command', sql]))
}

/** The id Cloudflare gives the target, for a remote one. */
export function checkTarget(
  wrangler: Wrangler,
  options: ResetOptions,
): string | undefined {
  assertNotProduction(options.database)
  if (options.local) return undefined
  if (!options.dev) throw new Error('A remote reset needs config/dev.json')
  // An empty list would let the id comparison pass without comparing anything.
  if (options.productionIds.length === 0) {
    throw new Error('No production database id found in workers/backup-cron/wrangler.toml, so none can be refused')
  }
  const info = parseWranglerJson(wrangler(['d1', 'info', options.database, '--json'])) as {
    uuid?: string
    name?: string
  }
  if (!info.uuid || !info.name) throw new Error('Cloudflare did not say which database this is')
  if (options.productionIds.includes(info.uuid)) {
    throw new Error(`Refusing to use "${options.database}": Cloudflare gives it the production database's id`)
  }
  assertSafeTarget({
    database: options.database,
    dev: options.dev,
    productionIds: options.productionIds,
    resolved: { uuid: info.uuid, name: info.name },
  })
  return info.uuid
}

export function tablesOf(
  wrangler: Wrangler,
  options: ResetOptions,
): string[] {
  return query(wrangler, options, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) =>
    String(r.name),
  )
}

export function counts(
  wrangler: Wrangler,
  options: ResetOptions,
  tables: readonly string[],
): Record<string, number> {
  // One row of sub-counts: D1 refuses a UNION ALL of this many terms.
  const counted = tables.filter((t) => !isHostTable(t))
  const sql = `SELECT ${counted.map((t) => `(SELECT COUNT(*) FROM "${t}") AS "${t}"`).join(', ')}`
  const [row = {}] = query(wrangler, options, sql)
  return Object.fromEntries(counted.map((t) => [t, Number(row[t])]))
}

export function assertMigrated(
  wrangler: Wrangler,
  options: ResetOptions,
  tables: readonly string[],
): void {
  if (!tables.includes('_migrations')) throw new Error('The database has no _migrations table: migrate it first')
  const applied = new Set(query(wrangler, options, 'SELECT name FROM _migrations').map((r) => String(r.name)))
  const pending = options.migrations.filter((m) => !applied.has(m))
  if (pending.length > 0) {
    throw new Error(
      `The database lacks ${pending.length} migration(s), first ${pending[0]}. Let the deploy apply them ` +
        '(or `npm run migrate:dev`), then reset; this command never runs a migration.',
    )
  }
}

/**
 * Data for an owner who cannot sign in is data nobody sees, and the usual cause is a mistyped address. The address
 * goes into the query and never into a message.
 */
export function assertOwnerAllowed(
  wrangler: Wrangler,
  options: ResetOptions,
): void {
  if (!options.owner.includes('@')) throw new Error('The owner must be an email address')
  const email = options.owner.trim().toLowerCase().replace(/'/g, "''")
  const [row] = query(
    wrangler,
    options,
    `SELECT COUNT(*) AS n FROM allowed_users a JOIN user_group_grants g ON g.email = a.email
     WHERE a.email = '${email}' AND a.status = 'active' AND g.group_id = 'expenses'`,
  )
  if (Number(row?.n ?? 0) > 0) return
  const why = "The owner's email is not an active user with the expenses group in this database's allow-list"
  if (!options.local && !options.ownerMayBeNew) throw new Error(`${why}: check config/access.json`)
  options.log(`Note: ${why}.`)
}
