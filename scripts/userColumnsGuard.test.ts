// @vitest-environment node
// Three columns decide who a ledger belongs to and who may change who gets in. The database holds most of the rules
// (migration 0049's triggers refuse an update of `legacy_owner` and an update that sets `is_first`, a unique index
// allows one first sign-in per person, and a person with a sign-in cannot be removed or replaced). A REPLACE gets past
// the triggers, which is why REPLACE is refused below. These tests read file text, so they catch the plain cases:
//
//  - `legacy_owner` is set by migration 0049 alone. No route, script or later migration writes it by name. (The restore
//    of the daily export writes the rows it holds back into an empty database, column list and all.)
//  - Nothing outside the four functions of the row (`src/domain/users.ts`) tests `legacy_owner` or `welcomed_at`. Every
//    rule asks `ownerOf`, `userKeyOf`, `isCarriedOver` or `hasStartedLedger`, so "carried over" and "started" have one
//    meaning each. The adapter that maps the row and the read-only operator check are the only other readers.
//  - `user_identities.is_first` marks a person's first sign-in, which decides who may change who gets in. Only the
//    files listed below may name it, so no path can start setting or moving the mark without being added here.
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
  [
    'functions/_shared/adapters/d1UserRepository.ts',
    'reads the row and maps it to `User`, and writes `welcomed_at` when a person starts a ledger; nothing else does',
  ],
  ['scripts/auth-check-legacy.mjs', 'the read-only count an operator runs before switching sign-in on'],
  ['functions/_shared/restoreReferences.ts', 'refuses a restore onto the number of a carried-over row'],
  ['functions/_shared/backupSystem.ts', 'names the columns the daily export keeps; decides nothing by them'],
  [
    'functions/_shared/systemRestoreSql.ts',
    'writes the export back into an empty database, a carried-over row with its address',
  ],
  ['scripts/demo/forgetPeople.ts', 'tells whom to keep when staging forgets people; writes neither column'],
  ['scripts/seedDev/testKit.ts', 'fills an in-memory database for the tests of the staging copy'],
  ['functions/_shared/testing/peopleKit.ts', 'makes up people for the tests of removing one; runs in tests alone'],
  ['functions/_shared/testing/storeWorld.ts', 'makes up people for the tests of the store; runs in tests alone'],
  ['functions/_shared/testing/sweepWorld.ts', 'makes up people for the tests of the daily sweep; runs in tests alone'],
  [
    'functions/_shared/sweep/sweepReads.ts',
    'leaves carried-over ledgers out of every read of the daily sweep, in the query; decides nothing else by it',
  ],
  ['scripts/offlineStart/signIn.mjs', 'gives the people of the browser checks a ledger, in a database in memory'],
  ['scripts/verify-new-ledger.mjs', 'reads whether a ledger was started, in that same database in memory'],
])

const NAMES = /\b(legacy_owner|welcomed_at|legacyOwner|welcomedAt)\b/i

/** Files that may name `is_first`, each with why. */
const MAY_NAME_FIRST = new Map([
  [MIGRATION, 'creates the column and the index that allows one per person'],
  ['functions/_shared/auth/sessionStatus.ts', "reads it for the status answer's `signIns[].first`; writes nothing"],
  [
    'functions/_shared/auth/findUser.ts',
    'inserts a sign-in as the first of a new person or of the carried-over ledger it claims, the one place it is 1',
  ],
  [
    'functions/_shared/auth/proof.ts',
    'reads it, so that only a first sign-in proves who someone is; writes no sign-in',
  ],
  ['functions/_shared/backupSystem.ts', 'names the column the daily export keeps; writes no row'],
  ['scripts/seedDev/testKit.ts', 'fills an in-memory database for the tests of the staging copy'],
  ['functions/_shared/testing/peopleKit.ts', 'makes up people for the tests of removing one; runs in tests alone'],
])

const FIRST = /\b(is_first|isFirst)\b/i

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

  it('include the first sign-in mark, named only by the files listed for it', () => {
    const naming = files.filter((file) => FIRST.test(readFileSync(join(ROOT, file), 'utf8')))
    expect(naming).toContain(MIGRATION)
    expect(naming.filter((file) => !MAY_NAME_FIRST.has(file))).toEqual([])
  })

  it('have legacy_owner written by name in migration 0049 alone', () => {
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

/** The tables of the app's own sign-in. */
const SIGN_IN_TABLES = ['users', 'user_identities', 'sessions', 'sign_in_flows', 'sign_in_attempts']

/**
 * Each statement in `text` that writes one of the sign-in tables with REPLACE. SQLite resolves a REPLACE's conflict by
 * deleting the row that was there, so on `user_identities` it can take a person's first sign-in away, and on `users` a
 * carried-over row's `legacy_owner`, with nothing failing. These tables are updated in place, never replaced.
 */
function replacesSignInRow(text: string): string[] {
  const tables = SIGN_IN_TABLES.join('|')
  const replace = new RegExp(
    `\\b(INSERT\\s+OR\\s+REPLACE|REPLACE|UPDATE\\s+OR\\s+REPLACE)\\s+(INTO\\s+)?((main|temp)\\s*\\.\\s*)?["\`[]?(${tables})\\b`,
    'gi',
  )
  return [...text.matchAll(replace)].map((m) => m[0])
}

describe('the sign-in tables', () => {
  it('are never written with REPLACE', () => {
    const replacing = files.filter((file) => replacesSignInRow(readFileSync(join(ROOT, file), 'utf8')).length > 0)
    expect(replacing).toEqual([])
  })

  it('are caught however the REPLACE is written', () => {
    for (const sql of [
      'INSERT OR REPLACE INTO user_identities (provider) VALUES (?)',
      'replace into users (id) values (?)',
      'REPLACE INTO "sessions" (token_hash) VALUES (?)',
      'INSERT OR REPLACE INTO main.users (id) VALUES (?)',
      'UPDATE OR REPLACE user_identities SET user_id = ?',
      'insert  or\n  replace into sign_in_flows (state_hash) values (?)',
    ]) {
      expect(replacesSignInRow(sql), sql).toHaveLength(1)
    }
    for (const sql of [
      'INSERT OR REPLACE INTO settings (owner) VALUES (?)',
      "SELECT replace(email, 'a', 'b') FROM users",
      'INSERT INTO user_identities (provider) VALUES (?) ON CONFLICT (provider, subject) DO UPDATE SET last_used_at = ?',
      'INSERT OR REPLACE INTO users_archive (id) VALUES (?)',
    ]) {
      expect(replacesSignInRow(sql), sql).toEqual([])
    }
  })
})
