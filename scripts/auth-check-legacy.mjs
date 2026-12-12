#!/usr/bin/env node
/**
 * Count the carried-over rows of `users` (people whose ledger existed before the app had its own sign-in), and say how
 * many are free and how many were started when migration 0049 seeded them, before sign-in is switched on.
 *
 *   npm run auth:check-legacy -- <database-name>          a remote D1 database, through wrangler
 *   npm run auth:check-legacy -- --sqlite <file>          a local SQLite copy, opened read-only
 *
 * Read-only: one SELECT. It prints counts and never an address. It also counts, as information rather than failures:
 *  - carried-over rows whose owner has no data left and is off the allow-list (removed at the old address, row kept);
 *  - owners at the old address with no row: someone let in after the migration has none by design;
 *  - owners that differ from another only by case or surrounding spaces, which the seed would make two people of;
 *  - owners that are not an address (no `@`), which could be read as a person's number.
 * Run the last two before the migration reaches production: a non-zero count there is a decision to make first.
 *
 * Exit 0 when it could read the counts, 2 when it could not.
 */
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { wranglerSaid } from './check-schema-drift.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Every owner at the old address, as migration 0049's seed reads them: an active address on the allow-list, and every
 * owner the nightly backup lists (`listOwners` in functions/_shared/db.ts: transactions, categories and settings).
 */
const OWNERS =
  "(SELECT owner FROM (SELECT email AS owner FROM allowed_users WHERE status = 'active' " +
  'UNION SELECT owner FROM transactions UNION SELECT owner FROM categories UNION SELECT owner FROM settings' +
  ") WHERE owner <> '')"

/** Owners in the list that share their lowercased, trimmed form with another: the seed would make two people of them. */
const LOOKALIKE =
  `(SELECT count(*) FROM ${OWNERS} o WHERE EXISTS (SELECT 1 FROM ${OWNERS} p ` +
  'WHERE p.owner <> o.owner AND lower(trim(p.owner)) = lower(trim(o.owner))))'

/** Owners with no `@`, which `userKeyOf` could read as a person's number. */
const NOT_ADDRESS = `(SELECT count(*) FROM ${OWNERS} o WHERE instr(o.owner, '@') = 0)`

export const LEGACY_QUERY =
  'SELECT ' +
  '(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL) AS carried, ' +
  '(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL AND free_reason IS NOT NULL) AS free, ' +
  '(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL AND welcomed_at IS NOT NULL) AS started, ' +
  `(SELECT count(*) FROM users WHERE legacy_owner IS NOT NULL AND legacy_owner NOT IN ${OWNERS}) AS emptied, ` +
  `(SELECT count(*) FROM ${OWNERS} o WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.legacy_owner = o.owner)) AS unrowed, ` +
  `${LOOKALIKE} AS lookalike, ${NOT_ADDRESS} AS notAddress`

/** The same owner counts for a database migration 0049 has not reached, which has no `users` table yet. */
export const OWNERS_QUERY = `SELECT (SELECT count(*) FROM ${OWNERS}) AS owners, ${LOOKALIKE} AS lookalike, ${NOT_ADDRESS} AS notAddress`

/**
 * @typedef {{
 *   carried: number; free: number; started: number; emptied: number;
 *   unrowed: number; lookalike: number; notAddress: number
 * }} Counts
 * @typedef {{ owners: number; lookalike: number; notAddress: number }} OwnerCounts
 */

/**
 * What a person sees. Every value goes through `Number`, so nothing but a number is printed whatever a query returns.
 * @param {Counts} counts
 * @returns {string[]}
 */
export function report({ carried, free, started, emptied, unrowed, lookalike, notAddress }) {
  return [
    `carried-over rows: ${Number(carried)}`,
    `  free: ${Number(free)}`,
    `  started when seeded: ${Number(started)}`,
    `  whose owner has no data and is not on the allow-list: ${Number(emptied)}`,
    `owners at the old address with no row: ${Number(unrowed)}`,
    `owners that differ from another only by case or spaces: ${Number(lookalike)}`,
    `owners that are not an address: ${Number(notAddress)}`,
  ]
}

/**
 * @param {OwnerCounts} counts
 * @returns {string[]}
 */
function reportOwners({ owners, lookalike, notAddress }) {
  return [
    'migration 0049 is not applied: no people yet',
    `owners the seed would give a row: ${Number(owners)}`,
    `owners that differ from another only by case or spaces: ${Number(lookalike)}`,
    `owners that are not an address: ${Number(notAddress)}`,
  ]
}

/**
 * One read of a remote database.
 * @param {string} database
 * @param {string} query
 * @param {typeof execFileSync} exec
 * @returns {Record<string, number>}
 */
function remoteRow(
  database,
  query,
  exec,
) {
  const out = exec('npx', ['wrangler', 'd1', 'execute', database, '--remote', '--json', '--command', query], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  // wrangler can print a banner before the JSON.
  const parsed = JSON.parse(String(out).slice(String(out).indexOf('[')))
  return parsed[0].results[0]
}

/**
 * One read of a local copy, opened read-only.
 * @param {string} file
 * @param {string} query
 * @returns {Promise<Record<string, number>>}
 */
async function localRow(
  file,
  query,
) {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return /** @type {Record<string, number>} */ (db.prepare(query).get())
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
  const read = (/** @type {string} */ query) => (local ? localRow(target, query) : remoteRow(target, query, exec))
  const said = (/** @type {unknown} */ error) =>
    local ? `: ${error instanceof Error ? error.message : String(error)}` : wranglerSaid(error)
  try {
    return { code: 0, out: report(/** @type {Counts} */ (/** @type {unknown} */ (await read(LEGACY_QUERY)))), err: [] }
  } catch (error) {
    if (!/no such table: users\b/i.test(said(error))) {
      return { code: 2, out: [], err: [`Could not read ${target}${said(error)}`] }
    }
  }
  try {
    const owners = /** @type {OwnerCounts} */ (/** @type {unknown} */ (await read(OWNERS_QUERY)))
    return { code: 0, out: reportOwners(owners), err: [] }
  } catch (error) {
    return { code: 2, out: [], err: [`Could not read ${target}${said(error)}`] }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { code, out, err } = await checkLegacy(process.argv.slice(2))
  for (const line of out) console.log(line)
  for (const line of err) console.error(line)
  process.exit(code)
}
