/**
 * Which rows of production the staging copy takes: one person's, and no other way to ask for any.
 *
 * Each table that staging empties (`EMPTIED_TABLES`) has one rule here, and the type fails the build when one has none.
 * The tables of who may sign in (`KEPT_TABLES`) are neither read from production nor written. So a table that a
 * migration adds is copied only once somebody has said whose rows it holds.
 */
import type { Row } from '#scripts/demo/model.ts'
import type { EMPTIED_TABLES } from '#scripts/demo/sql.ts'

export type Rule =
  /** The rows whose `owner` is the person. */
  | 'own'
  /** The table has no owner of its own: the rows that hang from a copied row of `parent`, by `column`. */
  | { parent: string; column: string }
  /** Nothing is copied, and why. */
  | { leftOut: string }

/** In the order the rows go in: a row after what it points at. */
export const RULES: Record<(typeof EMPTIED_TABLES)[number], Rule> = {
  accounts: 'own',
  categories: 'own',
  labels: 'own',
  flags: 'own',
  settings: 'own',
  goal_scenarios: 'own',
  installment_plans: 'own',
  transactions: 'own',
  transaction_labels: { parent: 'transactions', column: 'transaction_id' },
  account_statements: 'own',
  cash_actuals: 'own',
  wealth_accounts: 'own',
  wealth_checkins: 'own',
  wealth_checkin_entries: { parent: 'wealth_checkins', column: 'checkin_id' },
  recommendations: 'own',
  capture_events: 'own',
  capture_counters: 'own',
  capture_templates: 'own',
  capture_merchants: 'own',
  capture_card_bills: 'own',
  capture_same_answers: 'own',
  capture_cards: 'own',
  transaction_attachments: { leftOut: 'it names files in production’s bucket, which staging must not open or delete' },
  capture_keys: { leftOut: 'a key of production must not work on staging' },
  push_subscriptions: { leftOut: 'staging would send to the person’s own devices' },
  push_settings: { leftOut: 'it says how to notify devices that are not copied' },
  owner_revision: { leftOut: 'the next read makes a new one, so no browser takes its old copy for current' },
  ledger_cells: { leftOut: 'triggers on transactions fill it' },
  ledger_months: { leftOut: 'triggers on transactions fill it' },
}

const quoted = (text: string): string => `'${text.replace(/'/g, "''")}'`

/** The one statement that reads `table` for the copy, or null for a table that is left out. */
export function selectOf(
  table: string,
  rule: Rule,
  owner: string,
): string | null {
  if (rule === 'own') return `SELECT * FROM ${table} WHERE owner = ${quoted(owner)}`
  if ('leftOut' in rule) return null
  return `SELECT * FROM ${table} WHERE ${rule.column} IN (SELECT id FROM ${rule.parent} WHERE owner = ${quoted(owner)})`
}

/** Every reference between copied tables that the database enforces: column by column, the table it points into. */
export const LINKS: Record<string, Record<string, string>> = {
  transactions: { account_id: 'accounts', category_id: 'categories' },
  transaction_labels: { transaction_id: 'transactions', label_id: 'labels' },
  account_statements: { account_id: 'accounts' },
  wealth_checkin_entries: { checkin_id: 'wealth_checkins', account_id: 'wealth_accounts' },
}

/** Throws for a row of somebody else, whatever the statement asked for. */
export function assertOwn(
  table: string,
  rows: readonly Row[],
  owner: string,
): void {
  const others = rows.filter((row) => 'owner' in row && row.owner !== owner).length
  if (others > 0) throw new Error(`${others} row(s) of ${table} are not the operator's. Nothing was written`)
}

/**
 * Throws for a row that points at one that was not copied, which staging would refuse once it is already emptied. A
 * payment that arrives while production is read does this, and so would a row that points at another person's.
 */
export function assertLinked(copied: ReadonlyMap<string, readonly Row[]>): void {
  for (const [table, links] of Object.entries(LINKS)) {
    for (const [column, target] of Object.entries(links)) {
      const ids = new Set((copied.get(target) ?? []).map((row) => row.id ?? null))
      const loose = (copied.get(table) ?? []).filter((row) => !ids.has(row[column] ?? null)).length
      if (loose === 0) continue
      throw new Error(
        `${loose} row(s) of ${table} point at ${target} that were not copied: production changed while it was being read, or they are another person's. Nothing was written. Run it again`,
      )
    }
  }
}
