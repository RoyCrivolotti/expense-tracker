/**
 * How a restore writes the numbers rows point at categories and accounts by. A restore into an empty database keeps
 * them. Into one that others are using it cannot: these two tables hand out numbers from the highest in use, so a
 * removed person's may be somebody else's by now. Every other numbered table never gives a number out twice.
 */
import { userKeyOf } from '#src/domain/users.ts'
import type { BackupTables } from './restoreSql'
import { literal, type Expression, type Value } from './sqlText'

/** How a category or account number in the backup is written; `missing` stands for one the backup does not hold. */
type Reference = (
  id: unknown,
  missing: Value,
) => Value | Expression

export interface References {
  /** False when the database numbers categories and accounts itself, so their rows are inserted without one. */
  kept: boolean
  account: Reference
  category: Reference
}

const asTheyWere: Reference = (id) => (id ?? null) as Value

export const KEPT: References = { kept: true, account: asTheyWere, category: asTheyWere }

type Numbered = 'categories' | 'accounts'

const byId = (rows: object[]): object[] => (rows as { id: number }[]).toSorted((a, b) => Number(a.id) - Number(b.id))

/**
 * The number the database gave the row that had `id`, found by its place: the owner holds nothing before the script,
 * and each row is numbered above the last, so the rows stand in the order they were inserted in.
 */
function placed(
  owner: string,
  table: Numbered,
  rows: object[],
): Reference {
  const places = new Map((rows as { id: unknown }[]).map((row, place) => [row.id, place]))
  return (
    id,
    missing,
  ) => {
    const place = places.get(id)
    if (place === undefined) return missing
    return { sql: `(SELECT id FROM ${table} WHERE owner = ${literal(owner)} ORDER BY id LIMIT 1 OFFSET ${place})` }
  }
}

/** Every table a restore files rows in under an owner, all of which the new ledger has to be empty of. */
export const LEDGER_TABLES = [
  'categories',
  'accounts',
  'labels',
  'flags',
  'account_statements',
  'cash_actuals',
  'settings',
  'goal_scenarios',
  'installment_plans',
  'wealth_accounts',
  'wealth_checkins',
  'transactions',
  'transaction_attachments',
] as const

/** The number in `u<number>`, the one form a new owner takes. Anything else would file the ledger where nobody looks. */
function numberOf(owner: string): number {
  const key = userKeyOf(owner)
  if (!('id' in key)) {
    throw new Error(`--as takes u<number>, the number the person is signed in under now, not "${owner}"`)
  }
  return key.id
}

/**
 * Statements that stop the script before it writes anything, asked of the database it is applied to. Each fails on a
 * column that cannot be empty, and only when its condition holds: on `categories.owner` when no person with a number of
 * their own has this one (a new sign-up would be given it, and the ledger with it), on `categories.name` when their
 * ledger already holds something.
 */
function guards(owner: string): string[] {
  const person = `SELECT 1 FROM users WHERE id = ${literal(numberOf(owner))} AND legacy_owner IS NULL`
  const held = LEDGER_TABLES.map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE owner = ${literal(owner)})`)
  return [
    `INSERT INTO categories (owner, name) SELECT NULL, '' WHERE NOT EXISTS (${person})`,
    `INSERT INTO categories (owner, name) SELECT ${literal(owner)}, NULL WHERE ${held.join(' OR ')}`,
  ]
}

/** The tables in the order they must be inserted in, the references into them, and what has to run first. */
export function renumbering(
  owner: string,
  tables: BackupTables,
): { ordered: BackupTables; refs: References; guard: string[] } {
  const guard = guards(owner)
  const ordered = { ...tables, categories: byId(tables.categories), accounts: byId(tables.accounts) }
  return {
    ordered,
    refs: {
      kept: false,
      account: placed(owner, 'accounts', ordered.accounts),
      category: placed(owner, 'categories', ordered.categories),
    },
    guard,
  }
}
