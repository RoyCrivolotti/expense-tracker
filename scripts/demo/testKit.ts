/**
 * Test helpers for the demo reset: a wrangler that answers from node:sqlite, and the options a test starts from.
 * Imported only by tests.
 */
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase } from '#src/testing/sqliteD1.ts'
import { splitStatements } from '#scripts/sql-statements.mjs'
import type { ResetOptions, Wrangler } from './reset'

export const TODAY = '2026-12-07'
export const OWNER = 'demo-owner@example.com'
export const DEV = { d1DatabaseId: 'dev-id', d1DatabaseName: 'demo-dev' }
export const PROD_ID = 'prod-id'

/** A wrangler that answers from a node:sqlite database, recording the arguments of every call. */
export function fakeWrangler(
  db: DatabaseSync,
  sent: string[][] = [],
  info = { uuid: DEV.d1DatabaseId, name: DEV.d1DatabaseName },
): Wrangler {
  return (args) => {
    sent.push(args)
    if (args[1] === 'info') return JSON.stringify(info)
    if (args[1] === 'time-travel') return `banner\n${JSON.stringify({ bookmark: 'bookmark-1' })}`
    const sql = args[args.indexOf('--command') + 1] ?? ''
    let results: unknown[] = []
    for (const { sql: one } of splitStatements(sql)) {
      if (/^select/i.test(one)) results = db.prepare(one).all()
      else db.exec(one)
    }
    return JSON.stringify([{ results, success: true }])
  }
}

/** Every migration's name, as `_migrations` records it. */
export function migrationNames(): string[] {
  return (migratedDatabase().prepare('SELECT name FROM _migrations').all() as Array<{ name: string }>).map(
    (r) => r.name,
  )
}

export function resetOptions(overrides: Partial<ResetOptions> = {}): ResetOptions {
  return {
    database: 'local-demo',
    local: { persistTo: '/nowhere', config: '/nowhere/wrangler.toml' },
    owner: OWNER,
    today: TODAY,
    replace: true,
    migrations: migrationNames(),
    productionIds: [PROD_ID],
    log: () => undefined,
    saveReceiptKeys: () => '/nowhere/keys.txt',
    ...overrides,
  }
}

/**
 * A database at the current schema with foreign keys enforced, as D1 enforces them, and `owner` allowed to sign in
 * with the expenses group.
 */
export function deployedDatabase(owner = OWNER): DatabaseSync {
  const db = migratedDatabase()
  db.exec('PRAGMA foreign_keys = ON')
  db.prepare('INSERT INTO allowed_users (email, granted_by) VALUES (?, ?)').run(owner, owner)
  db.prepare("INSERT INTO user_group_grants (email, group_id) VALUES (?, 'expenses')").run(owner)
  return db
}

export function tableNames(db: DatabaseSync): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
    (r) => r.name,
  )
}
