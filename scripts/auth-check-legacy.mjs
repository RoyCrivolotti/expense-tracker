#!/usr/bin/env node
/**
 * Count the carried-over rows of `users` (people whose ledger existed before the app had its own sign-in), and say how
 * many are free and how many were started when migration 0049 seeded them, before sign-in is switched on.
 *
 *   npm run auth:check-legacy -- <database-name>          a remote D1 database, through wrangler
 *   npm run auth:check-legacy -- --sqlite <file>          a local SQLite copy, opened read-only
 *
 * Read-only: one SELECT. It prints counts and never an address. It also counts the owners at the old address (an active
 * address on the allow-list, or anyone with settings or categories) that have no row: someone let in after the
 * migration has none by design, so this is information, not a failure.
 *
 * Exit 0 when it could read the counts, 2 when it could not.
 */
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { wranglerSaid } from './check-schema-drift.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const LEGACY_QUERY =
  'SELECT ' +
  '(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL) AS carried, ' +
  '(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL AND free_reason IS NOT NULL) AS free, ' +
  '(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL AND welcomed_at IS NOT NULL) AS started, ' +
  '(SELECT count(*) FROM (' +
  "SELECT email AS owner FROM allowed_users WHERE status = 'active' " +
  'UNION SELECT owner FROM settings UNION SELECT owner FROM categories' +
  ") o WHERE o.owner <> '' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.legacy_owner = o.owner)) AS unrowed"

/**
 * @typedef {{ carried: number; free: number; started: number; unrowed: number }} Counts
 */

/**
 * What a person sees.
 * @param {Counts} counts
 * @returns {string[]}
 */
export function report({ carried, free, started, unrowed }) {
  return [
    `carried-over rows: ${Number(carried)}`,
    `  free: ${Number(free)}`,
    `  started when seeded: ${Number(started)}`,
    `owners at the old address with no row: ${Number(unrowed)}`,
  ]
}

/**
 * @param {string} database
 * @param {typeof execFileSync} exec
 * @returns {Counts}
 */
function remoteCounts(
  database,
  exec,
) {
  const out = exec('npx', ['wrangler', 'd1', 'execute', database, '--remote', '--json', '--command', LEGACY_QUERY], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  // wrangler can print a banner before the JSON.
  const parsed = JSON.parse(String(out).slice(String(out).indexOf('[')))
  return parsed[0].results[0]
}

/**
 * @param {string} file
 * @returns {Promise<Counts>}
 */
async function localCounts(file) {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return /** @type {Counts} */ (/** @type {unknown} */ (db.prepare(LEGACY_QUERY).get()))
  } finally {
    db.close()
  }
}

/**
 * Read the counts and say what to print, rather than printing, so a test can read what a person would see.
 * @param {string[]} argv
 * @param {{ exec?: typeof execFileSync }} [options]
 * @returns {Promise<{ code: 0 | 2; out: string[]; err: string[] }>}
 */
export async function checkLegacy(
  argv,
  { exec = execFileSync } = {},
) {
  const local = argv[0] === '--sqlite'
  const target = local ? argv[1] : argv[0]
  if (!target) {
    return {
      code: 2,
      out: [],
      err: ['usage: npm run auth:check-legacy -- <database-name>   or   -- --sqlite <file>'],
    }
  }
  try {
    const counts = local ? await localCounts(target) : remoteCounts(target, exec)
    return { code: 0, out: report(counts), err: [] }
  } catch (error) {
    const said = local ? `: ${error instanceof Error ? error.message : String(error)}` : wranglerSaid(error)
    const missing = /no such table/i.test(said) ? ['It has no users table: migration 0049 is not applied there.'] : []
    return { code: 2, out: [], err: [`Could not read ${target}${said}`, ...missing] }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { code, out, err } = await checkLegacy(process.argv.slice(2))
  for (const line of out) console.log(line)
  for (const line of err) console.error(line)
  process.exit(code)
}
