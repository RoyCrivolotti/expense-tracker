/**
 * Turns a demo ledger into the SQL that replaces a database's data with it, and says which tables that touches.
 *
 * Every table the migrations make is in exactly one of the two lists below, and a test fails when a migration adds
 * one that is in neither, so a new table is a decision rather than something the reset silently keeps or misses.
 */
import type { Cell, DemoLedger } from './model'

/**
 * Emptied whole, for every owner: everything a person's ledger, plans, captures and devices are made of. In delete
 * order, which D1's foreign keys need (a row before what it points at); the two ledger summary tables go last
 * because the triggers on `transactions` keep them while transactions are deleted.
 */
export const EMPTIED_TABLES = [
  'transaction_labels',
  'transaction_attachments',
  'transactions',
  'account_statements',
  'cash_actuals',
  'installment_plans',
  'flags',
  'labels',
  'categories',
  'accounts',
  'settings',
  'goal_scenarios',
  'wealth_checkin_entries',
  'wealth_checkins',
  'wealth_accounts',
  'recommendations',
  'capture_events',
  'capture_counters',
  'capture_templates',
  'capture_merchants',
  'capture_card_bills',
  'capture_same_answers',
  'capture_cards',
  'capture_keys',
  'push_subscriptions',
  'push_settings',
  'owner_revision',
  'ledger_cells',
  'ledger_months',
] as const

/**
 * Left as they are: who may sign in (`allowed_users`, `user_group_grants`, `access_requests`, and the app's own
 * sign-in: `users`, `user_identities`, `sessions`, `sign_in_flows`, `sign_in_attempts`), what a kept person has from
 * the store (`store_tokens`, `apple_subscriptions`), the free months removed sign-ins had (`free_month_notes`) and the check of their key (`free_month_key`), and which
 * migrations the database has had (`_migrations`), so the site keeps letting the same people in and the next deploy
 * applies nothing twice. `sqlite_sequence` is SQLite's own counter table.
 */
export const KEPT_TABLES = [
  '_migrations',
  'allowed_users',
  'user_group_grants',
  'access_requests',
  'users',
  'user_identities',
  'sessions',
  'sign_in_flows',
  'sign_in_attempts',
  'store_tokens',
  'apple_subscriptions',
  'free_month_notes',
  'free_month_key',
  'sqlite_sequence',
] as const

/** Tables a host adds that no migration makes, such as D1's own `_cf_` tables. Never touched. */
export function isHostTable(name: string): boolean {
  return name.startsWith('_cf_') || (name.startsWith('sqlite_') && name !== 'sqlite_sequence')
}

/** Tables in `names` that the reset has no rule for. A reset refuses to run while there are any. */
export function unclassifiedTables(names: readonly string[]): string[] {
  const known = new Set<string>([...EMPTIED_TABLES, ...KEPT_TABLES])
  return names.filter((name) => !known.has(name) && !isHostTable(name)).sort()
}

/** D1 refuses a statement longer than 100,000 bytes; this leaves room. */
export const MAX_STATEMENT_BYTES = 90_000

function literal(value: Cell): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Not a number SQL can hold: ${value}`)
    return String(value)
  }
  return `'${value.replace(/'/g, "''")}'`
}

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8')

/** Multi-row INSERTs for one table, each under `maxBytes`. */
export function insertStatements(
  table: string,
  rows: ReadonlyArray<Record<string, Cell>>,
  maxBytes = MAX_STATEMENT_BYTES,
): string[] {
  if (rows.length === 0) return []
  const columns = Object.keys(rows[0])
  const head = `INSERT INTO ${table} (${columns.join(', ')}) VALUES `
  const statements: string[] = []
  let values: string[] = []
  let size = bytes(head)
  for (const row of rows) {
    const keys = Object.keys(row)
    if (keys.length !== columns.length || keys.some((k, i) => k !== columns[i])) {
      throw new Error(`Rows of ${table} do not all have the same columns`)
    }
    const tuple = `(${columns.map((c) => literal(row[c] ?? null)).join(', ')})`
    if (bytes(head) + bytes(tuple) + 1 > maxBytes) throw new Error(`One row of ${table} is longer than a statement`)
    if (values.length > 0 && size + bytes(tuple) + 2 > maxBytes) {
      statements.push(head + values.join(', '))
      values = []
      size = bytes(head)
    }
    values.push(tuple)
    size += bytes(tuple) + 2
  }
  statements.push(head + values.join(', '))
  return statements
}

/** Statements that empty every table in `EMPTIED_TABLES` that `present` has. */
export function deleteStatements(present: readonly string[]): string[] {
  const has = new Set(present)
  return EMPTIED_TABLES.filter((t) => has.has(t)).map((t) => `DELETE FROM ${t}`)
}

/** The statements that fill an emptied database with the ledger, in an order its foreign keys accept. */
export function seedStatements(ledger: DemoLedger): string[] {
  return ledger.tables.flatMap(({ table, rows }) => insertStatements(table, rows))
}

/**
 * Statements grouped so each group, joined with `;`, stays under `maxBytes`: one group is one
 * `wrangler d1 execute --command`, which D1 runs as one batch.
 */
export function batches(
  statements: readonly string[],
  maxBytes = MAX_STATEMENT_BYTES,
): string[][] {
  const groups: string[][] = []
  let group: string[] = []
  let size = 0
  for (const statement of statements) {
    const length = bytes(statement) + 1
    if (group.length > 0 && size + length > maxBytes) {
      groups.push(group)
      group = []
      size = 0
    }
    group.push(statement)
    size += length
  }
  if (group.length > 0) groups.push(group)
  return groups
}

/** Row counts per table, for the seed's own summary. */
export function rowCounts(ledger: DemoLedger): Record<string, number> {
  return Object.fromEntries(ledger.tables.map(({ table, rows }) => [table, rows.length]))
}
