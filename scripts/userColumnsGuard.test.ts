// @vitest-environment node
// Two columns of `users` carry the protection of a carried-over ledger, so who reads and writes them is fixed here
// rather than left to each path to remember:
//
//  - `legacy_owner` is written by migration 0049 alone. No route, script or later migration sets or clears it, so the
//    `owner` a carried-over ledger is keyed by cannot be re-pointed.
//  - Nothing outside the four functions of the row (`src/domain/users.ts`) tests `legacy_owner` or `welcomed_at`. Every
//    rule asks `ownerOf`, `userKeyOf`, `isCarriedOver` or `hasStartedLedger`, so "carried over" and "started" have one
//    meaning each. The adapter that maps the row and the read-only operator check are the only other readers.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const SCANNED = ['src', 'functions', 'workers', 'scripts', 'migrations']
const CODE = /\.(ts|tsx|js|mjs|cjs|sql)$/
const TEST = /\.test\.(ts|tsx|js|mjs)$/

/** The one file that may write `legacy_owner`. */
const MIGRATION = 'migrations/0049_users_and_sessions.sql'

/** Files that may name the two columns, each with why. */
const MAY_NAME = new Map([
  [MIGRATION, 'creates the columns and seeds them'],
  ['src/domain/users.ts', 'the four functions of the row'],
  ['functions/_shared/adapters/d1UserRepository.ts', 'reads the row and maps it to `User`'],
  ['scripts/auth-check-legacy.mjs', 'the read-only count an operator runs before switching sign-in on'],
])

const NAMES = /\b(legacy_owner|welcomed_at|legacyOwner|welcomedAt)\b/

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist') out.push(...sourceFiles(path))
    } else if (CODE.test(entry.name) && !TEST.test(entry.name)) {
      out.push(path)
    }
  }
  return out
}

/** Each SQL statement in `text` that writes `users` and names `legacy_owner`, an upsert's update included. */
function writesLegacyOwner(text: string): string[] {
  const writes = /\b(INSERT(\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(\s+OR\s+\w+)?)\s+["`[]?users\b["`\]]?[^;`]*/gi
  return [...text.matchAll(writes)].map((m) => m[0]).filter((sql) => /\blegacy_owner\b/i.test(sql))
}

const files = SCANNED.flatMap(sourceFiles).map((path) => relative(ROOT, path))

describe('the columns that protect a carried-over ledger', () => {
  it('finds the files it guards', () => {
    expect(files).toContain(MIGRATION)
    expect(files).toContain('src/domain/users.ts')
  })

  it('are named only by the files listed here', () => {
    const naming = files.filter((file) => NAMES.test(readFileSync(join(ROOT, file), 'utf8')))
    expect(naming.filter((file) => !MAY_NAME.has(file))).toEqual([])
  })

  it('have legacy_owner written by migration 0049 alone', () => {
    const writers = files.filter(
      (file) => file !== MIGRATION && writesLegacyOwner(readFileSync(join(ROOT, file), 'utf8')).length > 0,
    )
    expect(writers).toEqual([])
    expect(writesLegacyOwner(readFileSync(join(ROOT, MIGRATION), 'utf8'))).toHaveLength(1)
  })
})

describe('writesLegacyOwner', () => {
  it('sees every way of writing the column', () => {
    for (const sql of [
      "INSERT INTO users (legacy_owner, created_at) VALUES (?, '')",
      'insert or ignore into users (legacy_owner) select 1',
      'INSERT OR REPLACE INTO "users" (id, legacy_owner) VALUES (?, ?)',
      'REPLACE INTO users (legacy_owner) VALUES (?)',
      'UPDATE users SET legacy_owner = ? WHERE id = ?',
      'UPDATE OR IGNORE users SET legacy_owner = NULL',
      'INSERT INTO users (created_at) VALUES (?) ON CONFLICT (id) DO UPDATE SET legacy_owner = NULL',
      'update `users`\n  set\n    legacy_owner = ?',
    ]) {
      expect(writesLegacyOwner(sql), sql).toHaveLength(1)
    }
  })

  it('leaves alone a read, a write to another table and a write that does not name it', () => {
    for (const sql of [
      'SELECT * FROM users WHERE legacy_owner = ?',
      'UPDATE users SET email = ? WHERE id = ?; SELECT legacy_owner FROM users',
      'INSERT INTO user_identities (provider, subject) VALUES (?, ?)',
      'UPDATE users_archive SET legacy_owner = NULL',
      'INSERT INTO users (created_at) VALUES (?)',
    ]) {
      expect(writesLegacyOwner(sql), sql).toEqual([])
    }
  })
})
