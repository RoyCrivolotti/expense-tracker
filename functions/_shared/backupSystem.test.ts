// @vitest-environment node
// The daily export of the tables that say who owns what, over the real schema. Every name, address and id is invented.
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { BackupAlerts } from '#src/domain/ports/backupAlerts.ts'
import { memoryBackupStore, type MemoryBackupStore } from '#src/testing/memoryBackupStore.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { ownerOf, type User } from '#src/domain/users.ts'
import { createD1ExpenseRepository } from './adapters/d1ExpenseRepository'
import { SYSTEM_OWNER, manifestKey, ownerBackupKey, systemTablesKey } from './backupKeys'
import type { BackupPolicy } from './backupPolicy'
import { keysOlderThan } from './backupPrune'
import { runAllBackups, runScheduledBackup, type BackupDeps } from './backupService'
import { readSystemTables } from './adapters/d1SystemTables'
import { LEFT_OUT_COLUMNS, LEFT_OUT_TABLES, SYSTEM_COLUMNS } from './backupSystem'
import { resolveChunkedBackup } from './chunkedBackupSettings'

const DAY = '2026-12-10'

const policy: BackupPolicy = {
  retentionDays: 14,
  maxBucketBytes: 512 * 1024 * 1024,
  maxSnapshotBytes: 5 * 1024 * 1024,
  bucketAlertThresholdFraction: 0.8,
}

/** Markers that must never reach the bucket, joined at run time so no scanner reads one as a secret. */
const marker = (name: string): string => ['never', 'exported', name].join('-')

/** Two people with a sign-in each, and a row in every table that the export must leave alone. */
function signInWorld(): DatabaseSync {
  const db = migratedDatabase()
  db.exec(`
    INSERT INTO users (id, email, free_reason, welcomed_at, created_at) VALUES (5, 'ana@example.com', NULL, '2026-11-01', '2026-11-01');
    INSERT INTO users (id, email, not_entitled_since, created_at) VALUES (6, 'bo@example.com', '2026-11-02', '2026-11-02');
    INSERT INTO user_identities (provider, subject, user_id, handle, email, apple_team_id, apple_refresh_token, is_first, added_at, last_used_at)
      VALUES ('apple', 'subject-ana', 5, 'handle-ana', 'ana@example.com', 'TEAM', '${marker('refresh')}', 1, 'a', 'b');
    INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at)
      VALUES ('google', 'subject-bo', 6, 'handle-bo', 1, 'a', 'b');
    INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at)
      VALUES ('${marker('session')}', 5, 'apple', 'web', 'a', 'a', 'a', 'a');
    INSERT INTO sign_in_flows (state_hash, mode, provider, surface, phase, nonce, challenge, user_id, handover_hash, proved_refresh_token, created_at, expires_at)
      VALUES ('${marker('state')}', 'sign-in', 'apple', 'web', 'started', '${marker('nonce')}', 'c', 5, '${marker('ticket')}', '${marker('flow-refresh')}', 'a', 'a');
    INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES ('${marker('counter')}', '*', 1, 1);
    INSERT INTO store_tokens (token, user_id, created_at) VALUES ('token-ana', 5, 'a'), ('token-gone', 99, 'a');
    INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
      VALUES ('1000', 5, 'Sandbox', 'p', 1, 1, 0, 'a', 'a', 'a'), ('1001', NULL, 'Production', 'p', 2, 0, 0, 'a', 'a', 'a');
    INSERT INTO categories (owner, name) VALUES ('u5', 'Groceries');
  `)
  return db
}

function alertsSpy(): BackupAlerts & { onBackupFailed: ReturnType<typeof vi.fn> } {
  return {
    onLargeSnapshot: vi.fn().mockResolvedValue(undefined),
    onBucketNearLimit: vi.fn().mockResolvedValue(undefined),
    onIncompleteBackup: vi.fn().mockResolvedValue(undefined),
    onInconsistentBackup: vi.fn().mockResolvedValue(undefined),
    onBackupFailed: vi.fn().mockResolvedValue(undefined),
  }
}

function depsFor(
  db: DatabaseSync,
  store: MemoryBackupStore,
  over: Partial<BackupDeps> = {},
): BackupDeps & { store: MemoryBackupStore } {
  const d1 = sqliteD1(db)
  return {
    repo: createD1ExpenseRepository({ DB: d1 }),
    alerts: alertsSpy(),
    policy,
    readSystemTables: () => readSystemTables(d1),
    ...over,
    store,
  }
}

function exported(
  store: MemoryBackupStore,
  day: string,
): Record<string, Record<string, unknown>[]> {
  return JSON.parse(store.objects.get(systemTablesKey(day))!) as Record<string, Record<string, unknown>[]>
}

const today = (): string => new Date().toISOString().slice(0, 10)

const chunked = resolveChunkedBackup({ BACKUP_MODE: 'chunked' })

describe('the export of who owns what', () => {
  it('holds every row of the four tables and nothing a session, a trip or a counter holds, nor a refresh token', async () => {
    const db = signInWorld()
    const store = memoryBackupStore()

    await runAllBackups(depsFor(db, store))

    const tables = exported(store, today())
    for (const table of Object.keys(SYSTEM_COLUMNS)) {
      const count = db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }
      expect(tables[table], table).toHaveLength(count.n)
    }
    expect(tables.user_identities!.map((r) => r.subject).sort()).toEqual(['subject-ana', 'subject-bo'])
    const system = [...store.objects].filter(([key]) => key.startsWith(`${SYSTEM_OWNER}/`))
    expect(system).toHaveLength(2)
    expect(system.map(([, body]) => body).join('')).not.toContain('never-exported')
    expect(JSON.stringify(tables)).not.toContain('apple_refresh_token')
  })

  it('names every column of the four tables as kept or left out, so a new one cannot slip in or be forgotten', () => {
    const db = migratedDatabase()
    for (const [table, columns] of Object.entries(SYSTEM_COLUMNS)) {
      const schema = (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map(
        (r) => r.name,
      )
      const leftOut = Object.keys(LEFT_OUT_COLUMNS[table as keyof typeof SYSTEM_COLUMNS] ?? {})
      expect([...columns, ...leftOut].sort(), table).toEqual(schema.sort())
    }
  })

  it('exports or names as left out, with a reason, every table that says which person a row is', () => {
    const db = migratedDatabase()
    const withUser = db
      .prepare(
        `SELECT DISTINCT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c
         WHERE m.type = 'table' AND c.name LIKE '%user\\_id' ESCAPE '\\'
         UNION SELECT m.name FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
         WHERE m.type = 'table' AND f."table" = 'users'`,
      )
      .all() as { name: string }[]

    expect(withUser.length).toBeGreaterThan(3)
    const decided = [...Object.keys(SYSTEM_COLUMNS), ...Object.keys(LEFT_OUT_TABLES)]
    expect(withUser.map((r) => r.name).filter((name) => !decided.includes(name))).toEqual([])
    for (const reason of Object.values(LEFT_OUT_TABLES)) expect(reason.length).toBeGreaterThan(10)
  })

  it('records the highest number ever given to a person, which a removed one may have held', async () => {
    const db = signInWorld()
    db.exec("INSERT INTO users (id, created_at) VALUES (40, 'a'); DELETE FROM users WHERE id = 40")

    expect((await readSystemTables(sqliteD1(db))).highestUserNumber).toBe(40)
  })

  it('is written once a day by the resumable backup, within the smallest budget it allows', async () => {
    const db = signInWorld()
    const store = memoryBackupStore()
    const deps = depsFor(db, store, { chunked: { ...chunked, enabled: true, maxOperations: 12 } })
    const read = vi.fn(deps.readSystemTables)
    deps.readSystemTables = read

    let line = ''
    for (let i = 0; i < 20 && !line.includes('complete'); i += 1) line = await runScheduledBackup(deps)
    store.resetCalls()
    await runScheduledBackup(deps)

    expect(line).toContain('complete')
    expect(read).toHaveBeenCalledTimes(1)
    expect(store.objects.has(manifestKey(SYSTEM_OWNER, today()))).toBe(true)
    expect(store.calls.put).toBe(0)
  })

  it.each([
    ['single-file', undefined],
    ['resumable', { ...chunked, enabled: true }],
  ])('a failed %s export still backs every owner up, is alerted and fails the run', async (_name, settings) => {
    const db = signInWorld()
    const store = memoryBackupStore()
    const alerts = alertsSpy()
    const deps = depsFor(db, store, {
      alerts,
      readSystemTables: () => Promise.reject(new Error('no such table')),
      ...(settings ? { chunked: settings } : {}),
    })

    await expect(runScheduledBackup(deps)).rejects.toThrow('the sign-in tables have no export')

    expect([...store.objects.keys()].some((key) => key.startsWith('u5/'))).toBe(true)
    expect(alerts.onBackupFailed).toHaveBeenCalledWith(
      expect.objectContaining({ owner: SYSTEM_OWNER, reason: 'no such table' }),
    )
  })

  it('counts towards the bytes the bucket alert is raised on', async () => {
    const store = memoryBackupStore()

    const { usedBytes } = await runAllBackups(depsFor(signInWorld(), store))

    const owners = store.objects.get(ownerBackupKey('u5', today()))!.length
    expect(usedBytes).toBeGreaterThan(owners + store.objects.get(systemTablesKey(today()))!.length)
  })
})

describe('the key the export is stored under', () => {
  const person = (over: Partial<User>): User => ({
    id: 1,
    legacyOwner: null,
    email: null,
    freeReason: null,
    notEntitledSince: null,
    welcomedAt: null,
    freeMonthBeganAt: null,
    createdAt: 'a',
    ...over,
  })

  it('is neither form an owner’s key takes: a number after u, or the address of a carried-over ledger', () => {
    expect(ownerOf(person({ id: 7 }))).not.toBe(SYSTEM_OWNER)
    expect(SYSTEM_OWNER).not.toMatch(/^u\d+$|@/)
  })

  it.each([
    ['single-file', undefined],
    ['resumable', { ...chunked, enabled: true }],
  ])('is never written over by the %s backup of a ledger stored under it', async (_name, settings) => {
    const db = signInWorld()
    db.exec(`INSERT INTO categories (owner, name) VALUES ('${SYSTEM_OWNER}', 'Impostor')`)
    const store = memoryBackupStore()
    const deps = depsFor(db, store, settings ? { chunked: settings } : {})

    await expect(runScheduledBackup(deps)).rejects.toThrow(`"${SYSTEM_OWNER}" is the key of the sign-in export`)

    expect([...store.objects.values()].join('')).not.toContain('Impostor')
    expect(exported(store, today()).users!.length).toBeGreaterThan(0)
    expect([...store.objects.keys()].filter((key) => key.startsWith(`${SYSTEM_OWNER}/`))).toHaveLength(2)
  })
})

describe('pruning the export', () => {
  const object = (key: string) => ({ key, size: 10 })
  const day = (
    date: string,
    complete = true,
  ) => [object(systemTablesKey(date)), ...(complete ? [object(manifestKey(SYSTEM_OWNER, date))] : [])]

  it('drops a day past retention, and keeps the newest complete day however old', () => {
    const objects = [...day('2026-10-01'), ...day('2026-10-02'), ...day('2026-10-03', false)]

    const dropped = keysOlderThan(objects, 14, DAY, new Set([SYSTEM_OWNER]))

    expect(dropped).toEqual([...day('2026-10-01'), ...day('2026-10-03', false)].map((o) => o.key))
  })

  it('is told by the backup that the export is kept like an owner’s', async () => {
    const store = memoryBackupStore({
      [systemTablesKey('2020-01-01')]: '{}',
      [manifestKey(SYSTEM_OWNER, '2020-01-01')]: '{}',
    })

    await runAllBackups(
      depsFor(signInWorld(), store, { readSystemTables: () => Promise.reject(new Error('down')) }),
    ).catch(() => undefined)

    expect(store.objects.has(manifestKey(SYSTEM_OWNER, '2020-01-01'))).toBe(true)
  })
})

describe('createBackupDeps', () => {
  it('reads the sign-in tables from the database it is given', async () => {
    const { createBackupDeps } = await import('./backupService')
    const deps = createBackupDeps({ DB: sqliteD1(signInWorld()) })

    expect((await deps.readSystemTables!()).users.length).toBeGreaterThan(0)
  })
})
