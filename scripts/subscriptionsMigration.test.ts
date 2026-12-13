// @vitest-environment node
// The migration that adds the two tables of a store subscription, applied to the databases it will meet: an empty one,
// and a copy at the migration before it holding people and their data. Every name, address and id is invented.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { applyMigration, migratedDatabase, migrationFiles } from '#src/testing/sqliteD1.ts'
import { splitStatements } from './sql-statements.mjs'

const FILE = '0050_subscriptions.sql'
const BEFORE = '0049'
const NEW_TABLES = ['apple_subscriptions', 'store_tokens']

/** The statements of the migration, as the deploy and the `--command` fallback run them. */
function statements(): string[] {
  return splitStatements(readFileSync(join(import.meta.dirname, '..', 'migrations', FILE), 'utf8')).map((s) => s.sql)
}

/** A database at 0049 with two people, a sign-in, a session and a ledger row, then the migration. */
function populatedAtBefore(): DatabaseSync {
  const db = migratedDatabase(BEFORE)
  db.exec(
    "INSERT INTO users (legacy_owner, email, free_reason, created_at) VALUES ('ana@example.com', 'ana@example.com', 'founding', '2027-01-01 00:00:00')",
  )
  db.exec(
    "INSERT INTO users (email, not_entitled_since, created_at) VALUES ('bo@example.com', '2027-01-02 00:00:00', '2027-01-02 00:00:00')",
  )
  db.exec(
    "INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at) SELECT 'google', 'fake-subject', max(id), 'fake-handle', 1, 'x', 'x' FROM users",
  )
  db.exec(
    "INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at) SELECT 'fake-hash', max(id), 'google', 'web', 'x', 'x', 'x', 'x' FROM users",
  )
  db.exec("INSERT INTO categories (name, owner) VALUES ('Groceries', 'ana@example.com')")
  db.exec(
    "INSERT INTO accounts (id, name, kind, settlement, owner) VALUES (1, 'Current', 'debit', 'immediate', 'ana@example.com')",
  )
  db.exec(
    "INSERT INTO transactions (date, budget_month, account_id, category_id, type, amount_cents, owner) SELECT '2026-11-03', '2026-11', 1, max(id), 'expense', 1250, 'ana@example.com' FROM categories",
  )
  return db
}

function migrated(): DatabaseSync {
  const db = populatedAtBefore()
  applyMigration(db, FILE)
  return db
}

/** Every column, index and trigger, so two runs of the file can be compared. */
function schemaOf(db: DatabaseSync): unknown[] {
  return db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all()
}

/** Everything the migration did not add: each definition, and each table's rows. */
function everythingElse(db: DatabaseSync): unknown {
  const schema = (schemaOf(db) as { type: string; name: string; tbl_name: string }[]).filter(
    (row) => !NEW_TABLES.includes(row.tbl_name),
  )
  const rows = schema
    .filter((row) => row.type === 'table')
    .map((row) => [row.name, db.prepare(`SELECT * FROM "${row.name}" ORDER BY 1`).all()])
  return { schema, rows }
}

function addToken(
  db: DatabaseSync,
  token: string,
  userId: number,
): void {
  db.prepare('INSERT INTO store_tokens (token, user_id, created_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    '2027-02-01 00:00:00',
  )
}

/** One subscription row; a column in `over` replaces the usual value. */
function addSubscription(
  db: DatabaseSync,
  over: Record<string, string | number | null> = {},
): void {
  const row: Record<string, string | number | null> = {
    original_transaction_id: 'fake-original-1',
    user_id: 1,
    environment: 'Production',
    product_id: 'fake.product.monthly',
    status: 1,
    auto_renew: 1,
    in_intro_offer: 0,
    apple_signed_at: '2027-02-01 00:00:00',
    checked_at: '2027-02-01 00:00:00',
    bound_at: '2027-02-01 00:00:00',
    ...over,
  }
  const columns = Object.keys(row)
  db.prepare(
    `INSERT INTO apple_subscriptions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
  ).run(...Object.values(row))
}

describe('the rules migration 0050 gives the database itself', () => {
  it('refuses a second row for one original transaction id, whoever it is for', () => {
    const db = migrated()
    addSubscription(db)
    expect(() => addSubscription(db, { user_id: 1 })).toThrow(/UNIQUE/)
    expect(() => addSubscription(db, { user_id: 2, environment: 'Sandbox' })).toThrow(/UNIQUE/)
    expect(() => addSubscription(db, { user_id: null })).toThrow(/UNIQUE/)
    expect(db.prepare('SELECT user_id, environment FROM apple_subscriptions').all()).toEqual([
      { user_id: 1, environment: 'Production' },
    ])
  })

  it('refuses a subscription with no original transaction id, which no second row would collide with', () => {
    const db = migrated()
    expect(() => addSubscription(db, { original_transaction_id: null })).toThrow(/NOT NULL/)
  })

  it('lets one person hold two tokens, and two subscriptions', () => {
    const db = migrated()
    addToken(db, 'fake-token-a', 1)
    addToken(db, 'fake-token-b', 1)
    addSubscription(db)
    addSubscription(db, { original_transaction_id: 'fake-original-2' })
    expect(db.prepare('SELECT count(*) AS n FROM store_tokens WHERE user_id = 1').get()).toEqual({ n: 2 })
    expect(db.prepare('SELECT count(*) AS n FROM apple_subscriptions WHERE user_id = 1').get()).toEqual({ n: 2 })
  })

  it('refuses a token that is already someone’s, and leaves it theirs', () => {
    const db = migrated()
    addToken(db, 'fake-token-a', 1)
    expect(() => addToken(db, 'fake-token-a', 2)).toThrow(/UNIQUE/)
    expect(db.prepare('SELECT token, user_id FROM store_tokens').all()).toEqual([{ token: 'fake-token-a', user_id: 1 }])
  })

  it('keeps a subscription whose person was removed, with no user', () => {
    const db = migrated()
    addSubscription(db, { user_id: null })
    expect(db.prepare('SELECT user_id FROM apple_subscriptions').all()).toEqual([{ user_id: null }])
  })

  it('takes an environment Apple has and no other', () => {
    const db = migrated()
    addSubscription(db, { environment: 'Sandbox' })
    expect(() =>
      addSubscription(db, { original_transaction_id: 'fake-original-2', environment: 'production' }),
    ).toThrow(/CHECK/)
  })

  it('never holds back the removal of a person, having no foreign key', () => {
    const db = migrated()
    // The first person has no sign-in or session, so nothing but these tables could point at their row.
    addToken(db, 'fake-token-a', 1)
    addSubscription(db)
    db.exec('DELETE FROM users WHERE id = 1')
    for (const table of NEW_TABLES) {
      expect(db.prepare(`PRAGMA foreign_key_list(${table})`).all()).toEqual([])
    }
  })
})

describe('migration 0050', () => {
  it('is the next migration after 0049', () => {
    const files = migrationFiles()
    expect(files[files.indexOf(FILE) - 1]?.startsWith(BEFORE)).toBe(true)
  })

  it('applies to an empty database and writes no row', () => {
    const db = migratedDatabase(BEFORE)
    applyMigration(db, FILE)
    for (const table of NEW_TABLES) {
      expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
    }
  })

  it('adds the two tables and their indexes, and nothing else', () => {
    const before = schemaOf(populatedAtBefore()) as { name: string }[]
    const known = new Set(before.map((row) => row.name))
    const added = (schemaOf(migrated()) as { name: string }[])
      .map((row) => row.name)
      .filter((name) => !known.has(name) && !name.startsWith('sqlite_'))
    expect(added.sort()).toEqual([
      'apple_subscriptions',
      'idx_apple_subscriptions_expires',
      'idx_apple_subscriptions_user',
      'idx_store_tokens_user',
      'store_tokens',
    ])
  })

  it('changes no table, row, index or trigger that was there before', () => {
    const db = populatedAtBefore()
    const before = everythingElse(db)
    applyMigration(db, FILE)
    expect(everythingElse(db)).toEqual(before)
  })

  it('leaves the same schema and rows when the whole file runs twice', () => {
    const db = migrated()
    addToken(db, 'fake-token-a', 1)
    addSubscription(db)
    const schema = schemaOf(db)
    const rows = NEW_TABLES.map((table) => db.prepare(`SELECT * FROM ${table}`).all())
    applyMigration(db, FILE)
    expect(schemaOf(db)).toEqual(schema)
    expect(NEW_TABLES.map((table) => db.prepare(`SELECT * FROM ${table}`).all())).toEqual(rows)
  })

  it('finishes cleanly when a run stopped part way is run again', () => {
    const all = statements()
    const clean = migrated()
    expect(all.length).toBeGreaterThan(1)
    for (let stop = 1; stop < all.length; stop++) {
      const db = populatedAtBefore()
      const before = everythingElse(db)
      for (const sql of all.slice(0, stop)) db.exec(sql)
      applyMigration(db, FILE)
      expect(schemaOf(db), `stopped after ${stop}`).toEqual(schemaOf(clean))
      expect(everythingElse(db), `stopped after ${stop}`).toEqual(before)
    }
  })

  it('names no address in the file', () => {
    expect(readFileSync(join(import.meta.dirname, '..', 'migrations', FILE), 'utf8')).not.toMatch(/@/)
  })
})
