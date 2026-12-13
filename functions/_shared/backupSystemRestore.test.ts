// @vitest-environment node
// A database rebuilt from the backups: the export of who owns what and each ledger, over the real schema. Invented data.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { memoryBackupStore, type MemoryBackupStore } from '#src/testing/memoryBackupStore.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'
import { createD1ExpenseRepository } from './adapters/d1ExpenseRepository'
import { findOrCreateUser, type VouchedSignIn } from './auth/findUser'
import { SYSTEM_OWNER, manifestKey, systemTablesKey } from './backupKeys'
import { readBackup, readSystemBackup } from './backupRestore'
import { runAllBackups } from './backupService'
import { readSystemTables } from './adapters/d1SystemTables'
import { loadDataset } from './db'
import { LEDGER_TABLES } from './restoreReferences'
import { restoreScript, restoreStatements, tablesOfDataset } from './restoreSql'
import { systemRestoreScript, systemRestoreStatements } from './systemRestoreSql'

const today = new Date().toISOString().slice(0, 10)

const policy = {
  retentionDays: 14,
  maxBucketBytes: 512 * 1024 * 1024,
  maxSnapshotBytes: 5 * 1024 * 1024,
  bucketAlertThresholdFraction: 0.8,
}

const silent = () => Promise.resolve()
const alerts = {
  onLargeSnapshot: silent,
  onBucketNearLimit: silent,
  onIncompleteBackup: silent,
  onInconsistentBackup: silent,
  onBackupFailed: silent,
}

const signIn = (subject: string): VouchedSignIn => ({
  provider: 'google',
  subject,
  email: `${subject}@example.com`,
  emailVerified: true,
  hostedDomain: null,
  emailIsRelay: false,
  appleTeamId: null,
  refreshToken: null,
})

async function created(
  db: DatabaseSync,
  subject: string,
): Promise<number> {
  const found = await findOrCreateUser(sqliteD1(db), signIn(subject))
  if (found.kind === 'refused') throw new Error('refused')
  return found.userId
}

/** A carried-over person, a new person with a ledger, and one removed whose number was the highest. */
async function world() {
  const db = migratedDatabase()
  db.exec(
    "INSERT INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES ('ana@example.com', 'ana@example.com', 'founding', 'a', 'a')",
  )
  const id = await created(db, 'bo')
  const gone = await created(db, 'gone')
  db.exec(`DELETE FROM user_identities WHERE user_id = ${gone}; DELETE FROM users WHERE id = ${gone}`)
  const owner = `u${id}`
  for (const sql of restoreStatements(owner, tablesOfDataset(syntheticLedger({ months: 3, perMonth: 12, seed: 2 })))) {
    db.exec(sql)
  }
  db.exec("DELETE FROM settings WHERE owner = 'owner@example.com'")
  const d1 = sqliteD1(db)
  const store = memoryBackupStore()
  await runAllBackups({
    repo: createD1ExpenseRepository({ DB: d1 }),
    store,
    alerts,
    policy,
    readSystemTables: () => readSystemTables(d1),
  })
  return { db, store, id, gone, owner }
}

function run(
  db: DatabaseSync,
  statements: string[],
): void {
  for (const sql of statements) db.exec(sql)
}

describe('a database rebuilt from the backups', () => {
  it('opens a new person’s ledger with the sign-in that opened it before', async () => {
    const { db, store, id, gone, owner } = await world()
    const before = await loadDataset({ DB: sqliteD1(db) }, owner)

    const rebuilt = migratedDatabase()
    run(rebuilt, systemRestoreStatements(await readSystemBackup(store, today)))
    run(rebuilt, restoreStatements(owner, (await readBackup(store, owner, today)).tables))

    expect(await findOrCreateUser(sqliteD1(rebuilt), signIn('bo'))).toEqual({ kind: 'found', userId: id })
    expect(await loadDataset({ DB: sqliteD1(rebuilt) }, owner)).toEqual(before)
    const people = (d: DatabaseSync) => d.prepare('SELECT id, legacy_owner, free_reason FROM users ORDER BY id').all()
    expect(people(rebuilt)).toEqual(people(db))
    // The removed person's number is not given out again.
    expect(await created(rebuilt, 'next')).toBeGreaterThan(gone)
  })

  it('stops before writing anything into a database that already has a sign-in', async () => {
    const { db, store } = await world()
    const people = db.prepare('SELECT * FROM users ORDER BY id').all()

    const statements = systemRestoreStatements(await readSystemBackup(store, today))

    expect(() => run(db, statements)).toThrow('NOT NULL constraint failed: users.created_at')
    expect(db.prepare('SELECT * FROM users ORDER BY id').all()).toEqual(people)
  })

  it('writes only the columns it knows, whatever the file holds', async () => {
    const { store } = await world()
    const tables = await readSystemBackup(store, today)
    tables.store_tokens = [{ token: 't', user_id: 1, created_at: 'a', 'x) VALUES (1); --': 1 }]

    const sql = systemRestoreStatements(tables).filter((s) => s.includes('store_tokens'))

    expect(sql).toEqual(["INSERT INTO store_tokens (token, user_id, created_at) VALUES ('t', 1, 'a')"])
  })

  it('is a script to read before applying, with one statement to a line group', async () => {
    const { store } = await world()

    const script = systemRestoreScript(await readSystemBackup(store, today), 'now')

    expect(script).toContain('new, empty database')
    expect(script).toContain('INSERT INTO user_identities')
    expect(script.endsWith(';\n')).toBe(true)
  })

  it('never restores a ledger under the key of the export', () => {
    expect(() =>
      restoreScript(SYSTEM_OWNER, tablesOfDataset(syntheticLedger({ months: 1, perMonth: 1, seed: 1 })), 'now'),
    ).toThrow('not of a ledger')
  })
})

describe('readSystemBackup', () => {
  const broken = async (spoil: (store: MemoryBackupStore) => void) => {
    const { store } = await world()
    spoil(store)
    return readSystemBackup(store, today)
  }
  const manifestOf = (store: MemoryBackupStore) =>
    JSON.parse(store.objects.get(manifestKey(SYSTEM_OWNER, today))!) as Record<string, unknown>
  const setManifest = (
    store: MemoryBackupStore,
    over: Record<string, unknown>,
  ) => store.objects.set(manifestKey(SYSTEM_OWNER, today), JSON.stringify({ ...manifestOf(store), ...over }))

  it.each<[string, (store: MemoryBackupStore) => void, string]>([
    ['no manifest', (s) => s.objects.delete(manifestKey(SYSTEM_OWNER, today)), 'no finished export'],
    ['a manifest that is not JSON', (s) => s.objects.set(manifestKey(SYSTEM_OWNER, today), 'x'), 'not an export'],
    ['another format', (s) => setManifest(s, { systemFormat: 9 }), 'not an export'],
    ['no tables file', (s) => s.objects.delete(systemTablesKey(today)), 'is missing'],
    ['a shortened tables file', (s) => s.objects.set(systemTablesKey(today), '{}'), 'characters'],
    [
      'other row counts',
      (s) => setManifest(s, { rows: { users: 99, user_identities: 0, apple_subscriptions: 0, store_tokens: 0 } }),
      'users: the manifest records 99',
    ],
  ])('refuses %s', async (_name, spoil, message) => {
    await expect(broken(spoil)).rejects.toThrow(message)
  })
})

describe('the query the restore doc has the operator run', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', '..', 'docs', 'BACKUPS.md'), 'utf8')
  const query = [...doc.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]!).find((sql) => sql.includes('holds_rows'))!

  const ask = (
    db: DatabaseSync,
    subject: string,
  ) => db.prepare(query.replace('<provider>', 'google').replace('<subject>', subject)).all()

  it('names the person who holds the sign-in, and counts what their new ledger holds', async () => {
    const { db, id } = await world()
    const fresh = await created(db, 'back-again')

    expect(ask(db, 'back-again')).toEqual([expect.objectContaining({ new_number: fresh, is_first: 1, holds_rows: 0 })])
    expect(ask(db, 'bo')).toEqual([expect.objectContaining({ new_number: id })])
    expect((ask(db, 'bo')[0] as { holds_rows: number }).holds_rows).toBe(1)
    expect(ask(db, 'nobody')).toEqual([])
  })

  it('looks in every table the restore refuses on', () => {
    expect([...query.matchAll(/FROM (\w+) WHERE owner/g)].map((m) => m[1])).toEqual([...LEDGER_TABLES])
  })

  it('only reads', () => {
    expect(query.trim()).toMatch(/^SELECT\b[^;]*;$/)
  })
})
