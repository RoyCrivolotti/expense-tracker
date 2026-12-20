// @vitest-environment node
// One removed person's ledger loaded back into the database everyone else is still using, under their new number: every
// row lands and nobody else's is touched. Real routes, real purge, real backup, over the real schema. Invented data.
import type { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ExpenseDataset } from '#src/domain/types.ts'
import { memoryBackupStore } from '#src/testing/memoryBackupStore.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postAccount } from '../api/expenses/accounts/index'
import { onRequestPut as putSettings } from '../api/expenses/settings/index'
import { createD1ExpenseRepository } from './adapters/d1ExpenseRepository'
import { removeUser } from './auth/removeUser'
import { readBackup } from './backupRestore'
import { runAllBackups } from './backupService'
import { loadDataset } from './db'
import { LEDGER_TABLES } from './restoreReferences'
import { restoreScript, restoreStatements, type BackupTables } from './restoreSql'
import { createExpenseWorld, OTHER, OWNER, pinClock, type World } from './testing/expenseWorld'
import { seedLedger, type SeededIds } from './testing/seedLedger'

const REMOVED = 'u2'
const RETURNED = 'u3'
/** Another new person, whose ledger is given one row at a time. */
const BUSY = 'u4'
const today = '2026-10-15'

const silent = () => Promise.resolve()
const alerts = {
  onLargeSnapshot: silent,
  onBucketNearLimit: silent,
  onIncompleteBackup: silent,
  onInconsistentBackup: silent,
  onBackupFailed: silent,
}

const policy = {
  retentionDays: 14,
  maxBucketBytes: 512 * 1024 * 1024,
  maxSnapshotBytes: 5 * 1024 * 1024,
  bucketAlertThresholdFraction: 0.8,
}

/** Every table with an `owner`, and the two that belong to a row of one. */
function tablesOf(db: DatabaseSync): { name: string; owned: boolean }[] {
  return (
    db
      .prepare(
        `SELECT name, EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'owner') AS owned
         FROM sqlite_master m WHERE type = 'table' AND name <> 'sqlite_sequence'`,
      )
      .all() as { name: string; owned: number }[]
  ).map((t) => ({ name: t.name, owned: t.owned === 1 }))
}

const rowsOf = (
  db: DatabaseSync,
  table: string,
): string[] =>
  db
    .prepare(`SELECT * FROM ${table}`)
    .all()
    .map((row) => JSON.stringify(row))

function hand(
  db: DatabaseSync,
  from: string,
  to: string,
): void {
  for (const { name, owned } of tablesOf(db)) {
    if (owned) db.prepare(`UPDATE ${name} SET owner = ? WHERE owner = ?`).run(to, from)
  }
}

/** A dataset with categories and accounts named instead of numbered, which is what a new number must not change. */
function byName(dataset: ExpenseDataset): unknown {
  const account = new Map(dataset.accounts.map((a) => [a.id, a.name]))
  const category = new Map(dataset.categories.map((c) => [c.id, c.name]))
  const named = <T extends { accountId: number; categoryId?: number }>(row: T) => ({
    ...row,
    accountId: account.get(row.accountId),
    ...(row.categoryId === undefined ? {} : { categoryId: category.get(row.categoryId) }),
  })
  return JSON.parse(
    JSON.stringify({
      ...dataset,
      accounts: dataset.accounts.map((a) => ({ ...a, id: a.name })),
      categories: dataset.categories.map((c) => ({ ...c, id: c.name })),
      transactions: dataset.transactions.map(named),
      installmentPlans: dataset.installmentPlans.map(named),
      accountStatements: dataset.accountStatements.map(named),
      attachments: dataset.attachments.map((a) => ({ ...a, id: a.id })),
      settings: {
        ...dataset.settings,
        defaultAccountId: account.get(dataset.settings.defaultAccountId!),
        investmentCategoryId: category.get(dataset.settings.investmentCategoryId!),
      },
    }),
  )
}

let db: DatabaseSync
let world: World
let ids: SeededIds
let before: ExpenseDataset
let tables: BackupTables

beforeAll(async () => {
  pinClock(today)
  db = migratedDatabase()
  db.exec("DELETE FROM settings WHERE owner = 'owner@example.com'")
  world = createExpenseWorld(db, sqliteD1(db))
  await seedLedger(world)
  hand(db, OWNER, OTHER)
  // Seeded second, so that the person who is removed holds the highest category and account numbers.
  ids = await seedLedger(world)
  await world.call(putSettings, {
    method: 'PUT',
    path: '/settings',
    body: { openingCashCents: 9_900, defaultAccountId: ids.card, investmentCategoryId: ids.travel },
  })
  hand(db, OWNER, REMOVED)
  // The person to be removed, the same one signed in again, and another new one: none carries a ledger over.
  db.exec(
    "INSERT INTO users (id, email, created_at) VALUES (2, 'back@example.com', 'a'), (3, 'back@example.com', 'a'), (4, 'busy@example.com', 'a')",
  )
  before = await loadDataset({ DB: sqliteD1(db) }, REMOVED)

  const store = memoryBackupStore()
  await runAllBackups({ repo: createD1ExpenseRepository({ DB: sqliteD1(db) }), store, alerts, policy })
  tables = (await readBackup(store, REMOVED, today)).tables

  await removeUser(world.env, 2, { way: 'asked' }, (statements) => world.env.DB.batch(statements))
  // Someone else adds an account afterwards, and the database hands them a number the removed person had.
  await world.call(postAccount, {
    method: 'POST',
    path: '/accounts',
    body: { name: 'Added since', kind: 'debit', settlement: 'immediate', active: true },
  })
})

afterAll(() => {
  vi.useRealTimers()
})

describe('a removed person’s ledger, restored under their new number', () => {
  it('starts from a database where one of their account numbers is someone else’s now', () => {
    const taken = db.prepare("SELECT id FROM accounts WHERE name = 'Added since'").get() as { id: number }

    expect(before.accounts.map((a) => a.id)).toContain(taken.id)
  })

  it('lands every row and touches no other owner’s', async () => {
    const snapshot = new Map(tablesOf(db).map((t) => [t.name, rowsOf(db, t.name)]))

    for (const sql of restoreStatements(RETURNED, tables, { renumber: true })) db.exec(sql)

    const restored = await loadDataset({ DB: sqliteD1(db) }, RETURNED)
    expect(byName(restored)).toEqual(byName(before))
    const mine = (sql: string) =>
      new Set(
        db
          .prepare(sql)
          .all()
          .map((r) => JSON.stringify(r)),
      )
    const parents: Record<string, Set<string>> = {
      transaction_labels: mine(
        `SELECT l.* FROM transaction_labels l JOIN transactions t ON t.id = l.transaction_id WHERE t.owner = '${RETURNED}'`,
      ),
      wealth_checkin_entries: mine(
        `SELECT e.* FROM wealth_checkin_entries e JOIN wealth_checkins c ON c.id = e.checkin_id WHERE c.owner = '${RETURNED}'`,
      ),
    }
    for (const { name, owned } of tablesOf(db)) {
      const now = rowsOf(db, name)
      const held = snapshot.get(name)!
      expect(now, name).toEqual(expect.arrayContaining(held))
      const added = now.filter((row) => !held.includes(row))
      expect(now.length, name).toBe(held.length + added.length)
      for (const row of added) {
        if (owned) expect((JSON.parse(row) as { owner: string }).owner, name).toBe(RETURNED)
        else expect(parents[name]?.has(row), `${name} ${row}`).toBe(true)
      }
    }
  })

  it('never carries an old number over for an account that was not in the backup', () => {
    const orphaned = {
      ...tables,
      settings: [{ ...(tables.settings[0] as object), defaultAccountId: 999_999 }],
      installmentPlans: tables.installmentPlans.map((p) => ({ ...p, accountId: 999_999 })),
    }

    const sql = restoreStatements('u9', orphaned, { renumber: true }).join('\n')

    expect(sql).not.toContain('999999')
  })

  it('keeps the numbers when the owner is not changed', () => {
    expect(restoreScript(REMOVED, tables, 'now')).toContain(`INSERT INTO accounts (id, owner`)
  })
})

const everything = (): unknown => tablesOf(db).map((t) => [t.name, rowsOf(db, t.name)])

function apply(owner: string): void {
  for (const sql of restoreStatements(owner, tables, { renumber: true })) db.exec(sql)
}

/** One row of `table` under `owner`, copied from a row somebody else holds. */
function borrow(
  table: string,
  owner: string,
): void {
  if (table === 'settings') {
    db.prepare('INSERT INTO settings (owner) VALUES (?)').run(owner)
    return
  }
  const columns = (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map(
    (c) => c.name,
  )
  const values = columns.map((column) => {
    if (column === 'owner') return `'${owner}'`
    if (column === 'id') return 'NULL'
    return column === 'object_key' ? `'borrowed'` : column
  })
  const { changes } = db
    .prepare(`INSERT INTO ${table} (${columns.join(', ')}) SELECT ${values.join(', ')} FROM ${table} LIMIT 1`)
    .run()
  expect(changes, table).toBe(1)
}

describe('a restore under a new number that must not happen', () => {
  it.each(['u04', 'U4', 'u0', 'u', 'u-1', 'u1.5', ' u3', 'u3 ', 'u99999999999999999999', 'sam@example.com', ''])(
    'is never written for --as "%s"',
    (owner) => {
      expect(() => restoreStatements(owner, tables, { renumber: true })).toThrow('u<number>')
    },
  )

  it('stops where no person has that number, so the next one to sign up cannot inherit the ledger', () => {
    const was = everything()

    expect(() => apply('u5')).toThrow('NOT NULL constraint failed: categories.owner')
    expect(everything()).toEqual(was)
  })

  it('stops on a carried-over person, whose ledger is kept under their address and not under a number', () => {
    const was = everything()

    expect(() => apply('u1')).toThrow('NOT NULL constraint failed: categories.owner')
    expect(everything()).toEqual(was)
  })

  it.each(LEDGER_TABLES)('stops when the new ledger already holds a row of %s', (table) => {
    // Copied rows may point at rows of the person they were copied from, which is beside the point here.
    db.exec('PRAGMA foreign_keys = OFF')
    borrow(table, BUSY)
    db.exec('PRAGMA foreign_keys = ON')
    const was = everything()

    try {
      expect(() => apply(BUSY)).toThrow('NOT NULL constraint failed: categories.name')
      expect(everything()).toEqual(was)
    } finally {
      db.prepare(`DELETE FROM ${table} WHERE owner = ?`).run(BUSY)
    }
  })

  it('checks every table a restore files under an owner', () => {
    const filed = restoreStatements(RETURNED, tables).flatMap((sql) => {
      const insert = /^INSERT INTO (\w+) \(([^)]*)\)/.exec(sql)
      return insert && /\bowner\b/.test(insert[2]!) ? [insert[1]!] : []
    })

    expect([...new Set(filed)].sort()).toEqual([...LEDGER_TABLES].sort())
  })
})
