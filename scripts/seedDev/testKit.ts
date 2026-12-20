/**
 * Test helpers for the staging copy: a production with a row of every person in every table the migrations make, the
 * table of tomorrow included, and a wrangler that answers for both databases. Imported only by tests.
 */
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase } from '#src/testing/sqliteD1.ts'
import { migrationNames } from '#scripts/demo/cli.ts'
import type { Cell } from '#scripts/demo/model.ts'
import { fakeWrangler, resetOptions, tableNames } from '#scripts/demo/testKit.ts'
import type { Wrangler } from '#scripts/demo/wrangler.ts'
import type { SeedOptions } from './run'

export const SOURCE = 'ledger-prod'
export const TARGET = 'ledger-dev'
export const OPERATOR = "o'perator@example.com"

/** Owners the operator's could be taken for: longer, shorter, in capitals, and one of the app's own sign-in. */
export const OTHERS = [
  `co-${OPERATOR}`,
  `${OPERATOR}.example`,
  OPERATOR.toUpperCase(),
  'perator@example.com',
  '%@example.com',
  'u_7',
]

/** Every number in a person's rows, ids included, so a number found in a copy says whose row it came from. */
export const numberOf = (owner: string): number => 1000 * ([...OTHERS, OPERATOR].indexOf(owner) + 1)

/** Columns a CHECK limits to a few values. One a migration adds makes the fill fail until it is added here. */
const CHECKED: Record<string, Cell> = {
  'accounts.kind': 'debit',
  'accounts.settlement': 'immediate',
  'wealth_accounts.kind': 'cash',
  type: 'expense',
  answer: 'yes',
  same: 1,
  grouped: 1,
  amount_minus: 1,
  not_card_bill: 1,
  mode: 'daily',
  'access_requests.status': 'pending',
  'allowed_users.status': 'active',
  environment: 'Sandbox',
  is_first: 1,
}
const OWNER_COLUMNS = ['owner', 'email', 'legacy_owner']

interface Column {
  name: string
  type: string
}

function cellOf(
  table: string,
  { name, type }: Column,
  owner: string,
): Cell {
  if (OWNER_COLUMNS.includes(name)) return owner
  const checked = CHECKED[`${table}.${name}`] ?? CHECKED[name]
  if (checked !== undefined) return checked
  // The last part of the name first: `item_a` has to sort before `item_b`. Quotes, a semicolon, a comment and a line
  // break are what a statement could be cut at.
  return type === 'TEXT' ? `${name.slice(-1)} "${owner}"; -- '\n€` : numberOf(owner)
}

/** One row of each person in every table, each text naming its person. `_migrations` is nobody's. */
export function fillForEveryone(
  db: DatabaseSync,
  people = [...OTHERS.slice(0, 3), OPERATOR, ...OTHERS.slice(3)],
): void {
  db.exec('PRAGMA foreign_keys = OFF')
  for (const table of tableNames(db)) {
    if (table === '_migrations' || table.startsWith('sqlite_')) continue
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as Column[]
    for (const owner of people) {
      const values = columns.map((column) => cellOf(table, column, owner))
      // Triggers have put the ledger's sums there already.
      db.prepare(`INSERT OR REPLACE INTO ${table} VALUES (${columns.map(() => '?').join(', ')})`).run(...values)
    }
  }
  if (db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new Error('The filled rows do not hold together')
  db.exec('PRAGMA foreign_keys = ON')
}

/** A database at the current schema that has its migrations on record, as a deployed one does. */
export function deployed(): DatabaseSync {
  const db = migratedDatabase()
  db.exec('PRAGMA foreign_keys = ON')
  const record = db.prepare('INSERT OR IGNORE INTO _migrations (name) VALUES (?)')
  for (const name of migrationNames()) record.run(name)
  return db
}

/** Production, with a row of everyone everywhere. */
export function production(): DatabaseSync {
  const db = deployed()
  fillForEveryone(db)
  return db
}

/** Each is asked by its own name, as on Cloudflare. */
export function bothEnds(
  source: DatabaseSync,
  target: DatabaseSync,
  sent: string[][] = [],
): Wrangler {
  const ends: Record<string, Wrangler> = {
    [SOURCE]: fakeWrangler(source, sent),
    [TARGET]: fakeWrangler(target, sent, { uuid: 'dev-id', name: TARGET }),
  }
  return (args) => ends[args[1] === 'execute' ? args[2] : args[1] === 'info' ? args[2] : args[3]](args)
}

export function seedOptions(overrides: Partial<SeedOptions> = {}): SeedOptions {
  return {
    ...resetOptions(),
    migrations: migrationNames(),
    source: SOURCE,
    database: TARGET,
    owner: OPERATOR,
    ...overrides,
  }
}
