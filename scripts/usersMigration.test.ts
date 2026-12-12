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
const NEW_TABLES = ['sessions', 'sign_in_attempts', 'sign_in_flows', 'user_identities', 'users']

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
 * by hand, or let in before the allow-list existed), on it with no data yet, revoked with nothing left, and one with
 * nothing but transactions (whose categories were someone else's, which no route allows but a hand edit could).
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
  db.prepare(
    "INSERT INTO transactions (date, budget_month, account_id, category_id, type, amount_cents, owner) VALUES ('2026-11-04', '2026-11', 1, 1, 'expense', 900, ?)",
  ).run('tx@example.com')
  return db
}

/**
 * Who the seed must give a row: every active address on the allow-list, and every owner the nightly backup lists (anyone
 * with transactions, categories or settings).
 */
const SEEDED = [
  'ana@example.com', // on the allow-list, with data
  'back@example.com', // revoked, yet data is still there under the address
  'bo@example.com', // categories only, not on the allow-list
  'cy@example.com', // settings only, not on the allow-list
  'dev@example.com', // on the allow-list, nothing yet
  'owner@example.com', // the settings row migrations 0003 and 0011 leave under their placeholder
  'tx@example.com', // transactions only, not on the allow-list
]

/** Every column, index and trigger, so two runs of the file can be compared. */
function schemaOf(db: DatabaseSync): unknown[] {
  return db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all()
}

/** A database at 0049 with three people (no sign-ins yet), as the seed leaves it. */
function withPeople(): DatabaseSync {
  const db = migratedDatabase(BEFORE)
  db.exec('DELETE FROM settings')
  applyMigration(db, FILE)
  for (const at of ['2027-01-01 00:00:00', '2027-01-02 00:00:00', '2027-01-03 00:00:00']) {
    db.prepare('INSERT INTO users (created_at) VALUES (?)').run(at)
  }
  return db
}

/** Attaches a sign-in to a person; `first` left out writes no `is_first` at all. */
function attach(
  db: DatabaseSync,
  subject: string,
  userId: number,
  first?: number,
): void {
  const columns = first === undefined ? '' : ', is_first'
  const value = first === undefined ? '' : `, ${first}`
  db.prepare(
    `INSERT INTO user_identities (provider, subject, user_id, handle, added_at, last_used_at${columns}) VALUES ('google', ?, ?, ?, 'x', 'x'${value})`,
  ).run(subject, userId, `handle-${subject}`)
}

function firstOf(
  db: DatabaseSync,
  subject: string,
): unknown {
  return db.prepare('SELECT is_first FROM user_identities WHERE subject = ?').get(subject)
}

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

describe('the first sign-in of migration 0049', () => {
  it('is not a sign-in written without the mark', () => {
    const db = withPeople()
    attach(db, 's1', 1)
    expect(firstOf(db, 's1')).toEqual({ is_first: 0 })
  })

  it('is refused a second time for one person, by the database itself', () => {
    const db = withPeople()
    attach(db, 's1', 1, 1)
    attach(db, 's2', 1, 0)
    expect(() => attach(db, 's3', 1, 1)).toThrow(/UNIQUE/)
    expect(() => db.prepare("UPDATE user_identities SET is_first = 1 WHERE subject = 's2'").run()).toThrow(
      /UNIQUE|is_first/,
    )
  })

  it('is one each for different people', () => {
    const db = withPeople()
    attach(db, 's1', 1, 1)
    attach(db, 's2', 2, 1)
    expect(db.prepare('SELECT count(*) AS n FROM user_identities WHERE is_first = 1').get()).toEqual({ n: 2 })
  })

  it('cannot be moved onto a person who has one: a move that forgets to reset the mark fails as a whole', () => {
    const db = withPeople()
    attach(db, 'kept', 1, 1)
    attach(db, 'moved', 2, 1)
    expect(() => db.prepare("UPDATE user_identities SET user_id = 1 WHERE subject = 'moved'").run()).toThrow(/UNIQUE/)
    expect(db.prepare("SELECT user_id, is_first FROM user_identities WHERE subject = 'moved'").get()).toEqual({
      user_id: 2,
      is_first: 1,
    })
  })

  it('is 0 or 1 and nothing else', () => {
    const db = withPeople()
    expect(() => attach(db, 's1', 1, 2)).toThrow(/CHECK/)
    expect(() => attach(db, 's2', 1, -1)).toThrow(/CHECK/)
  })

  it('is given to nobody by the seed, which writes no sign-in', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    expect(users(db).length).toBe(SEEDED.length)
    expect(db.prepare('SELECT count(*) AS n FROM user_identities').get()).toEqual({ n: 0 })
  })

  it('is guarded by a unique index on the person, partial to the first sign-in', () => {
    const db = withPeople()
    const index = db.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE name = 'idx_identities_first'").get() as
      { tbl_name: string; sql: string } | undefined
    expect(index?.tbl_name).toBe('user_identities')
    expect(index?.sql).toMatch(/^CREATE UNIQUE INDEX/)
    expect(index?.sql).toMatch(/\(user_id\)\s+WHERE is_first = 1$/)
  })

  it('leaves no table for choosing between two ledgers', () => {
    const db = withPeople()
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'link_choices'").all()).toEqual([])
  })

  it('leaves the same schema when the whole file runs twice', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const once = schemaOf(db)
    applyMigration(db, FILE)
    expect(schemaOf(db)).toEqual(once)
  })
})

describe('the rules migration 0049 gives the database itself', () => {
  it('refuses any update of legacy_owner, whatever the code that asks', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const carried = users(db)[0].id
    for (const sql of [
      'UPDATE users SET legacy_owner = NULL WHERE id = ?',
      "UPDATE users SET legacy_owner = 'other@example.com' WHERE id = ?",
      "UPDATE main.users SET legacy_owner = lower(legacy_owner) || 'x' WHERE id = ?",
    ]) {
      expect(() => db.prepare(sql).run(carried), sql).toThrow(/legacy_owner/)
    }
    db.prepare("INSERT INTO users (created_at) VALUES ('2027-01-01 00:00:00')").run()
    const fresh = Math.max(...users(db).map((row) => row.id))
    expect(() => db.prepare("UPDATE users SET legacy_owner = 'ana@example.com.' WHERE id = ?").run(fresh)).toThrow(
      /legacy_owner/,
    )
  })

  it('lets every other column of a person change, the same legacy_owner be written back, and the row go', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const row = users(db)[0]
    db.prepare("UPDATE users SET email = 'new@example.com', free_reason = NULL WHERE id = ?").run(row.id)
    db.prepare('UPDATE users SET legacy_owner = legacy_owner WHERE id = ?').run(row.id)
    expect(users(db)[0]).toMatchObject({ legacy_owner: row.legacy_owner, email: 'new@example.com', free_reason: null })
    db.prepare('DELETE FROM users WHERE id = ?').run(row.id)
    expect(users(db).map((r) => r.id)).not.toContain(row.id)
  })

  it('never sets a first sign-in by an update', () => {
    const db = withPeople()
    attach(db, 'later', 1, 0)
    expect(() => db.prepare("UPDATE user_identities SET is_first = 1 WHERE subject = 'later'").run()).toThrow(
      /is_first/,
    )
    expect(firstOf(db, 'later')).toEqual({ is_first: 0 })
  })

  it('lets a first sign-in be inserted, and be reset when it moves to another person', () => {
    const db = withPeople()
    attach(db, 'own', 1, 1)
    attach(db, 'moving', 2, 1)
    db.prepare("UPDATE user_identities SET user_id = 1, is_first = 0 WHERE subject = 'moving'").run()
    expect(db.prepare('SELECT subject, user_id, is_first FROM user_identities ORDER BY subject').all()).toEqual([
      { subject: 'moving', user_id: 1, is_first: 0 },
      { subject: 'own', user_id: 1, is_first: 1 },
    ])
  })

  it('refuses a sign-in or a session for a person who does not exist, and a person removed with sign-ins left', () => {
    const db = withPeople()
    expect(() => attach(db, 'nobody', 999, 1)).toThrow(/FOREIGN KEY/)
    const session = db.prepare(
      "INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at) VALUES (?, ?, 'google', 'web', 'x', 'x', 'x', 'x')",
    )
    expect(() => session.run('t1', 999)).toThrow(/FOREIGN KEY/)
    session.run('t2', null)
    attach(db, 'kept', 2, 1)
    expect(() => db.prepare('DELETE FROM users WHERE id = 2').run()).toThrow(/FOREIGN KEY/)
  })

  it('refuses a REPLACE that would clear the legacy_owner of a person with a sign-in', () => {
    const db = populatedAtBefore()
    applyMigration(db, FILE)
    const carried = users(db)[0]
    attach(db, 'claimed', carried.id, 1)
    expect(() =>
      db.prepare("INSERT OR REPLACE INTO users (id, legacy_owner, created_at) VALUES (?, NULL, 't')").run(carried.id),
    ).toThrow(/FOREIGN KEY/)
    expect(() =>
      db.prepare("INSERT OR REPLACE INTO users (legacy_owner, created_at) VALUES (?, 't')").run(carried.legacy_owner),
    ).toThrow(/FOREIGN KEY/)
    expect(users(db)[0]).toEqual(carried)
  })

  it('refuses a REPLACE that would give the number of a person with a sign-in to someone else', () => {
    const db = withPeople()
    attach(db, 'own', 1, 1)
    expect(() => db.prepare('UPDATE OR REPLACE users SET id = 1 WHERE id = 2').run()).toThrow(/FOREIGN KEY/)
    expect(users(db).map((row) => row.id)).toEqual([1, 2, 3])
  })

  it('does not refuse a REPLACE of a sign-in, which only the rule against REPLACE and its guard cover', () => {
    // Nothing points at a sign-in, so no key can refuse deleting one, and SQLite fires no trigger for the delete inside
    // a REPLACE. The REPLACE resolves the unique index too: it removes the person's first sign-in and makes another one.
    const db = withPeople()
    attach(db, 'first', 1, 1)
    attach(db, 'later', 1, 0)
    db.prepare(
      "INSERT OR REPLACE INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at) VALUES ('google', 'later', 1, 'handle-later', 1, 'x', 'x')",
    ).run()
    expect(db.prepare('SELECT subject, is_first FROM user_identities').all()).toEqual([
      { subject: 'later', is_first: 1 },
    ])
  })

  it('removes a person only after their sessions and sign-ins', () => {
    const db = withPeople()
    attach(db, 'own', 1, 1)
    db.prepare(
      "INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at) VALUES ('t', 1, 'google', 'web', 'x', 'x', 'x', 'x')",
    ).run()
    // Either wrong order is refused and changes nothing.
    expect(() => db.exec('DELETE FROM users WHERE id = 1')).toThrow(/FOREIGN KEY/)
    db.exec('BEGIN')
    db.exec('DELETE FROM user_identities WHERE user_id = 1')
    expect(() => db.exec('DELETE FROM users WHERE id = 1')).toThrow(/FOREIGN KEY/)
    db.exec('ROLLBACK')
    expect(users(db).map((row) => row.id)).toEqual([1, 2, 3])
    db.exec("UPDATE sessions SET user_id = NULL, ended_at = 'x', ended_why = 'removed' WHERE user_id = 1")
    db.exec('DELETE FROM user_identities WHERE user_id = 1')
    db.exec('DELETE FROM users WHERE id = 1')
    expect(users(db).map((row) => row.id)).toEqual([2, 3])
    expect(db.prepare('SELECT user_id, ended_why FROM sessions').all()).toEqual([
      { user_id: null, ended_why: 'removed' },
    ])
  })

  it('lets a person go while a sign-in trip of theirs is still on file', () => {
    // Deleting an account is proven by a fresh sign-in, whose trip row is still there when the person is removed.
    const db = withPeople()
    db.prepare(
      "INSERT INTO sign_in_flows (state_hash, mode, provider, surface, phase, nonce, challenge, user_id, created_at, expires_at) VALUES ('s', 'prove', 'google', 'web', 'returned', 'n', 'c', 3, 'x', 'x')",
    ).run()
    db.prepare('DELETE FROM users WHERE id = 3').run()
    expect(db.prepare('SELECT user_id FROM sign_in_flows').all()).toEqual([{ user_id: 3 }])
  })

  it('finishes cleanly when a run stopped part way is run again', () => {
    const all = statements()
    const clean = populatedAtBefore()
    applyMigration(clean, FILE)
    for (let stop = 1; stop < all.length; stop++) {
      const db = populatedAtBefore()
      for (const sql of all.slice(0, stop)) db.exec(sql)
      applyMigration(db, FILE)
      expect(schemaOf(db), `stopped after ${stop}`).toEqual(schemaOf(clean))
      expect(
        users(db).map((row) => [row.id, row.legacy_owner, row.free_reason]),
        `stopped after ${stop}`,
      ).toEqual(users(clean).map((row) => [row.id, row.legacy_owner, row.free_reason]))
    }
  })
})
