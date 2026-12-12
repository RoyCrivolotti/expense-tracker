// @vitest-environment node
// The migration that adds people, sign-ins and sessions, applied to the databases it will meet: an empty one, and a copy
// at the migration before it with several owners in it. Every address is invented.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { applyMigration, migratedDatabase, migrationFiles } from '#src/testing/sqliteD1.ts'
import { splitStatements } from './sql-statements.mjs'

const FILE = '0049_users_and_sessions.sql'
const BEFORE = '0048'
const NEW_TABLES = ['link_choices', 'sessions', 'sign_in_attempts', 'sign_in_flows', 'user_identities', 'users']

/** The statements of the migration, as the deploy and the `--command` fallback run them. */
function statements(): string[] {
  return splitStatements(readFileSync(join(import.meta.dirname, '..', 'migrations', FILE), 'utf8')).map((s) => s.sql)
}

const SEED = (): string => {
  const seed = statements().filter((sql) => /^INSERT\b/i.test(sql))
  expect(seed).toHaveLength(1)
  return seed[0]
}

interface UserRow {
  id: number
  legacy_owner: string | null
  email: string | null
  free_reason: string | null
  not_entitled_since: string | null
  welcomed_at: string | null
  created_at: string
}

function users(db: DatabaseSync): UserRow[] {
  return db.prepare('SELECT * FROM users ORDER BY id').all() as unknown as UserRow[]
}

/** Every table that is there before the migration, with its definition and all its rows. */
function snapshot(db: DatabaseSync): Record<string, { sql: string; rows: unknown[] }> {
  const tables = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as { name: string; sql: string }[]
  const out: Record<string, { sql: string; rows: unknown[] }> = {}
  for (const { name, sql } of tables) {
    if (NEW_TABLES.includes(name)) continue
    out[name] = { sql, rows: db.prepare(`SELECT * FROM "${name}" ORDER BY 1`).all() }
  }
  return out
}

/** The indexes and triggers on the tables that are there before the migration. */
function indexesAndTriggers(db: DatabaseSync): unknown[] {
  return db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('index', 'trigger') ORDER BY name")
    .all()
    .filter((row) => !NEW_TABLES.includes((row as { tbl_name: string }).tbl_name))
}

/**
 * A copy at 0048 with the owners a live database can hold: on the allow-list with data, with data and not on it (removed
 * by hand, or let in before the allow-list existed), on it with no data yet, and revoked with nothing left.
 */
function populatedAtBefore(): DatabaseSync {
  const db = migratedDatabase(BEFORE)
  const allow = db.prepare('INSERT INTO allowed_users (email, status) VALUES (?, ?)')
  allow.run('ana@example.com', 'active')
  allow.run('dev@example.com', 'active')
  allow.run('gone@example.com', 'revoked')
  allow.run('back@example.com', 'revoked')
  const category = db.prepare('INSERT INTO categories (name, owner) VALUES (?, ?)')
  for (const owner of ['ana@example.com', 'ana@example.com', 'bo@example.com', 'back@example.com']) {
    category.run('Groceries', owner)
  }
  const settings = db.prepare('INSERT INTO settings (owner) VALUES (?)')
  settings.run('ana@example.com')
  settings.run('cy@example.com')
  settings.run('')
  db.prepare(
    "INSERT INTO accounts (id, name, kind, settlement, owner) VALUES (1, 'Current', 'debit', 'immediate', ?)",
  ).run('ana@example.com')
  db.prepare(
    "INSERT INTO transactions (date, budget_month, account_id, category_id, type, amount_cents, owner) VALUES ('2026-11-03', '2026-11', 1, 1, 'expense', 1250, ?)",
  ).run('ana@example.com')
  return db
}

/** Who the seed must give a row: every active address on the allow-list, and everyone with settings or categories. */
const SEEDED = [
  'ana@example.com', // on the allow-list, with data
  'back@example.com', // revoked, yet data is still there under the address
  'bo@example.com', // categories only, not on the allow-list
  'cy@example.com', // settings only, not on the allow-list
  'dev@example.com', // on the allow-list, nothing yet
  'owner@example.com', // the settings row migrations 0003 and 0011 leave under their placeholder
]

describe('migration 0049', () => {
  it('is the next migration after 0048', () => {
    const files = migrationFiles()
    expect(files.at(-1)).toBe(FILE)
    expect(files.at(-2)?.startsWith(BEFORE)).toBe(true)
  })

  it('applies to an empty database and seeds nobody', () => {
    const db = migratedDatabase(BEFORE)
    db.exec('DELETE FROM settings')
    applyMigration(db, FILE)
    expect(users(db)).toEqual([])
    for (const table of NEW_TABLES) {
      expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
    }
  })

  it('seeds one row for each owner, an owner with data but not on the allow-list included', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    expect(
      users(db)
        .map((row) => row.legacy_owner)
        .sort(),
    ).toEqual(SEEDED)
  })

  it('leaves out a revoked address with no data, and the empty owner', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const owners = users(db).map((row) => row.legacy_owner)
    expect(owners).not.toContain('gone@example.com')
    expect(owners).not.toContain('')
    expect(owners).not.toContain(null)
  })

  it('makes every seeded row free, carried over and started', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const rows = users(db)
    expect(rows.length).toBe(SEEDED.length)
    for (const row of rows) {
      expect(row.legacy_owner).toBe(row.email)
      expect(row.free_reason).toBe('founding')
      expect(row.welcomed_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
      expect(row.created_at).toBe(row.welcomed_at)
      expect(row.not_entitled_since).toBeNull()
    }
  })

  it('gives the same rows when its seed runs twice', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const first = users(db)
    db.exec(SEED())
    expect(users(db)).toEqual(first)
  })

  it('gives the same rows when the whole file runs twice', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const first = users(db)
    applyMigration(db, FILE)
    expect(users(db)).toEqual(first)
  })

  it('changes no table, row, index or trigger that was there before', () => {
    const db = populatedAtBefore()
    const tables = snapshot(db)
    const others = indexesAndTriggers(db)
    applyMigration(db, FILE)
    expect(snapshot(db)).toEqual(tables)
    expect(indexesAndTriggers(db)).toEqual(others)
  })

  it('names no address in the file', () => {
    expect(readFileSync(join(import.meta.dirname, '..', 'migrations', FILE), 'utf8')).not.toMatch(/@/)
  })

  it('never gives a removed person’s number to someone else', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const last = Math.max(...users(db).map((row) => row.id))
    db.prepare('DELETE FROM users WHERE id = ?').run(last)
    db.prepare("INSERT INTO users (created_at) VALUES ('2027-01-01 00:00:00')").run()
    expect(Math.max(...users(db).map((row) => row.id))).toBe(last + 1)
  })

  it('accepts any provider name, so a new kind of sign-in needs no rebuild', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    db.prepare(
      "INSERT INTO user_identities (provider, subject, user_id, handle, added_at, last_used_at) VALUES ('emailed-code', 's1', 1, 'h1', 'x', 'x')",
    ).run()
    expect(db.prepare('SELECT provider FROM user_identities').all()).toEqual([{ provider: 'emailed-code' }])
  })
})
