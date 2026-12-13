// @vitest-environment node
// The entitlement's first body and the list of writes allowed without it, over the real migrations.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { clockStatement, getEntitlement, refreshClock } from './entitlement'
import { ALLOWED_WRITES, isAllowedWrite } from './allowedWrites'
import { refuseUnentitledWrite } from './writeGuard'

const NOW = new Date('2027-03-01T09:00:00.000Z')

let sqlite: DatabaseSync
let db: D1Database

function addUser(columns: { free_reason?: string; not_entitled_since?: string } = {}): number {
  const row = sqlite
    .prepare(
      "INSERT INTO users (email, free_reason, not_entitled_since, created_at) VALUES ('p@example.com', ?, ?, '2027-01-01') RETURNING id",
    )
    .get(columns.free_reason ?? null, columns.not_entitled_since ?? null) as { id: number }
  return row.id
}

const clockOf = (id: number) =>
  (sqlite.prepare('SELECT not_entitled_since FROM users WHERE id = ?').get(id) as { not_entitled_since: string | null })
    .not_entitled_since

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
})

describe('getEntitlement', () => {
  it('answers free and entitled for a person with the free mark', async () => {
    expect(await getEntitlement(db, addUser({ free_reason: 'founding' }), NOW)).toEqual({
      state: 'free',
      entitled: true,
      until: null,
      renews: false,
      productId: null,
      removeAfter: null,
    })
  })

  it('answers lapsed and not entitled for anyone else, with the removal date 90 days after the clock', async () => {
    expect(await getEntitlement(db, addUser({ not_entitled_since: '2027-01-01 00:00:00' }), NOW)).toEqual({
      state: 'lapsed',
      entitled: false,
      until: null,
      renews: false,
      productId: null,
      removeAfter: '2027-04-01T00:00:00.000Z',
    })
    expect((await getEntitlement(db, addUser(), NOW)).removeAfter).toBeNull()
  })

  it('gives every seeded carried-over row the free mark', async () => {
    const seeded = sqlite.prepare('SELECT id FROM users').all() as { id: number }[]
    expect(seeded.length).toBeGreaterThan(0)
    for (const { id } of seeded) expect((await getEntitlement(db, id, NOW)).state).toBe('free')
  })

  it('throws for a person with no row, never answering a default', async () => {
    await expect(getEntitlement(db, 999_999, NOW)).rejects.toThrow(/no row/)
  })

  it('throws when the table cannot be read', async () => {
    const id = addUser({ free_reason: 'gift' })
    sqlite.exec('PRAGMA foreign_keys = OFF; DROP TABLE users')

    await expect(getEntitlement(db, id, NOW)).rejects.toThrow(/no such table/)
  })
})

describe('the entitlement clock', () => {
  it('starts when a person is found not entitled, and is not moved while it runs', async () => {
    const id = addUser()
    await refreshClock(db, id, NOW)
    expect(clockOf(id)).toBe(NOW.toISOString())

    await refreshClock(db, id, new Date('2027-05-01T00:00:00.000Z'))
    expect(clockOf(id)).toBe(NOW.toISOString())
  })

  it('stops when the person is entitled', async () => {
    const id = addUser({ free_reason: 'gift', not_entitled_since: '2027-01-01 00:00:00' })
    expect(await refreshClock(db, id, NOW)).toMatchObject({ entitled: true })
    expect(clockOf(id)).toBeNull()
  })

  it('is one statement a batch can carry', async () => {
    const id = addUser()
    await db.batch([clockStatement(db, id, { entitled: false }, NOW)])
    expect(clockOf(id)).toBe(NOW.toISOString())
  })
})

describe('the writes allowed without entitlement', () => {
  it('hold the account routes, leaving, welcome and switching things off', () => {
    expect(ALLOWED_WRITES.map((w) => `${w.method} ${w.path}`)).toEqual([
      'POST /api/auth/sign-out',
      'POST /api/auth/sign-out-everywhere',
      'POST /api/auth/welcome',
      'POST /api/account/sign-ins/start',
      'POST /api/account/sign-ins/finish',
      'DELETE /api/account/sign-ins/:id',
      'DELETE /api/account',
      'DELETE /api/capture-keys/:id',
      'DELETE /api/push-subscriptions/:id',
    ])
    for (const write of ALLOWED_WRITES) expect(write.why.trim()).not.toBe('')
  })

  it('match by exact method and path, `:id` being one segment', () => {
    expect(isAllowedWrite('DELETE', '/api/account/sign-ins/abc')).toBe(true)
    expect(isAllowedWrite('DELETE', '/api/capture-keys/7')).toBe(true)
    for (const [method, path] of [
      ['POST', '/api/account'],
      ['DELETE', '/api/account/sign-ins'],
      ['DELETE', '/api/account/sign-ins/abc/more'],
      ['DELETE', '/api/capture-keys'],
      ['POST', '/api/capture-keys'],
      ['PATCH', '/api/capture-keys/7'],
      ['POST', '/api/push-subscriptions'],
      ['PUT', '/api/push-settings'],
      ['POST', '/api/auth/sign-out/x'],
      ['POST', '/api/auth/start'],
      ['POST', '/api/expenses/transactions'],
      ['POST', '/api/recommendations/1/dismiss'],
    ] as const) {
      expect(isAllowedWrite(method, path), `${method} ${path}`).toBe(false)
    }
  })

  it('let any write under /api/store/ through, and nothing that only starts like it', () => {
    expect(isAllowedWrite('POST', '/api/store/apple/transactions')).toBe(true)
    expect(isAllowedWrite('PUT', '/api/store/anything')).toBe(true)
    expect(isAllowedWrite('POST', '/api/store')).toBe(false)
    expect(isAllowedWrite('POST', '/api/store/')).toBe(false)
    expect(isAllowedWrite('POST', '/api/storefront')).toBe(false)
  })
})

describe('refuseUnentitledWrite', () => {
  it('answers 503 for a write by a request with no person, and lets its reads through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const refused = await refuseUnentitledWrite(db, null, 'POST', '/api/expenses/transactions')

    expect(refused?.status).toBe(503)
    expect(await refuseUnentitledWrite(db, null, 'GET', '/api/expenses/reference')).toBeNull()
  })
})
