// @vitest-environment node
// The entitlement read from D1, over the real migrations: what it reads, that every failure throws, and the clock it
// keeps. Transaction and product ids are made up.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { getEntitlement, refreshClock } from './entitlement'

const NOW = new Date('2027-03-01T09:00:00.000Z')

let sqlite: DatabaseSync
let db: D1Database

function addUser(columns: { free_reason?: string; not_entitled_since?: string } = {}): number {
  const row = sqlite
    .prepare(
      "INSERT INTO users (email, free_reason, not_entitled_since, created_at) VALUES ('p@example.com', ?, ?, '2027-01-01T00:00:00.000Z') RETURNING id",
    )
    .get(columns.free_reason ?? null, columns.not_entitled_since ?? null) as { id: number }
  return row.id
}

let nextId = 1
function addSubscription(
  userId: number | null,
  fields: Record<string, string | number | null> = {},
): void {
  const row: Record<string, string | number | null> = {
    original_transaction_id: String(nextId++).padStart(16, '0'),
    user_id: userId,
    environment: 'Production',
    product_id: 'example.fake.monthly',
    status: 1,
    expires_at: '2027-03-31T23:59:59.999Z',
    grace_expires_at: null,
    auto_renew: 1,
    in_intro_offer: 0,
    revoked_at: null,
    apple_signed_at: '2027-03-01T00:00:00.000Z',
    checked_at: '2027-03-01T00:00:00.000Z',
    bound_at: '2027-02-01T00:00:00.000Z',
    ...fields,
  }
  const names = Object.keys(row)
  sqlite
    .prepare(`INSERT INTO apple_subscriptions (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...Object.values(row))
}

const clockOf = (id: number) =>
  (sqlite.prepare('SELECT not_entitled_since FROM users WHERE id = ?').get(id) as { not_entitled_since: string | null })
    .not_entitled_since

/** `db` with every statement it is asked to prepare written down. */
function recording(): { db: D1Database; statements: string[] } {
  const statements: string[] = []
  const proxy = new Proxy(db, {
    get: (
      target,
      key,
    ) =>
      key === 'prepare'
        ? (sql: string) => {
            statements.push(sql)
            return target.prepare(sql)
          }
        : (Reflect.get(target, key) as unknown),
  })
  return { db: proxy, statements }
}

/** `db` whose statements on `table` fail the way a D1 that cannot be reached does. */
function failingOn(table: string): D1Database {
  return new Proxy(db, {
    get: (
      target,
      key,
    ) =>
      key === 'prepare'
        ? (sql: string) => {
            if (!sql.includes(table)) return target.prepare(sql)
            const fail = () => Promise.reject(new Error('D1_ERROR: Network connection lost'))
            const statement = { all: fail, first: fail, run: fail, raw: fail }
            return { ...statement, bind: () => statement }
          }
        : (Reflect.get(target, key) as unknown),
  })
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getEntitlement', () => {
  it('answers a free person from their row alone, never reading their subscriptions', async () => {
    const id = addUser({ free_reason: 'gift' })
    addSubscription(id, { status: 5 })
    const spy = recording()

    expect(await getEntitlement(spy.db, id, NOW)).toMatchObject({ state: 'free', entitled: true })
    expect(spy.statements.length).toBeGreaterThan(0)
    expect(spy.statements.filter((sql) => sql.includes('apple_subscriptions'))).toEqual([])

    sqlite.exec('DROP TABLE apple_subscriptions')
    expect(await getEntitlement(db, id, NOW)).toMatchObject({ state: 'free' })
  })

  it('decides from the person’s own rows, a Sandbox purchase counting like any other', async () => {
    const someoneElse = addUser()
    addSubscription(someoneElse)
    addSubscription(null)
    const id = addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' })
    expect(await getEntitlement(db, id, NOW)).toMatchObject({ state: 'lapsed', productId: null })

    addSubscription(id, { environment: 'Sandbox', in_intro_offer: 1 })
    expect(await getEntitlement(db, id, NOW)).toEqual({
      state: 'trial',
      entitled: true,
      until: '2027-03-31T23:59:59.999Z',
      renews: true,
      productId: 'example.fake.monthly',
      removeAfter: null,
    })
  })

  it('throws on every read that fails, never answering lapsed or free', async () => {
    const id = addUser()
    addSubscription(id)
    await expect(getEntitlement(failingOn('apple_subscriptions'), id, NOW)).rejects.toThrow(/D1_ERROR/)
    await expect(getEntitlement(failingOn('users'), id, NOW)).rejects.toThrow(/D1_ERROR/)
    await expect(getEntitlement(db, 999_999, NOW)).rejects.toThrow(/no row/)

    sqlite.exec('DROP TABLE apple_subscriptions')
    await expect(getEntitlement(db, id, NOW)).rejects.toThrow(/no such table: apple_subscriptions/)
    sqlite.exec('PRAGMA foreign_keys = OFF; DROP TABLE users')
    await expect(getEntitlement(db, id, NOW)).rejects.toThrow(/no such table: users/)
  })

  it('answers the same with every Apple setting set or unset, since it reads none', async () => {
    const id = addUser()
    addSubscription(id, { environment: 'Sandbox' })
    const unset = await getEntitlement(db, id, NOW)
    for (const name of [
      'APPLE_ACCEPT_SANDBOX',
      'APPLE_API',
      'APPLE_BUNDLE_ID',
      'APPLE_PRODUCT_IDS',
      'APPLE_APP_APPLE_ID',
    ]) {
      vi.stubEnv(name, name === 'APPLE_ACCEPT_SANDBOX' ? '0' : 'fake')
    }
    expect(await getEntitlement(db, id, NOW)).toEqual(unset)
    expect(unset.entitled).toBe(true)
  })

  it('takes no settings anywhere in its files, and nothing that talks to Apple', () => {
    const sources = readdirSync(import.meta.dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    expect(sources).toContain('decide.ts')
    for (const file of sources) {
      const text = readFileSync(join(import.meta.dirname, file), 'utf8')
      expect(text, file).not.toMatch(/\benv\b|process\.|APPLE_[A-Z]/)
      expect(text, file).not.toMatch(/from '\.\.\/apple\/(?!appleStoreApi')/)
    }
  })
})

describe('refreshClock with subscriptions', () => {
  it.each([
    ['a lapsed subscription', { status: 2, expires_at: '2027-02-28T23:59:59.999Z' }, '2027-02-28T23:59:59.999Z'],
    ['a renewal missed for a day', { expires_at: '2027-02-28T09:00:00.000Z' }, '2027-02-28T09:00:00.000Z'],
    ['a refund', { revoked_at: '2027-02-14T12:00:00.000Z' }, '2027-02-14T12:00:00.000Z'],
    [
      'grace that ran out',
      { status: 3, expires_at: '2027-01-31T00:00:00.000Z', grace_expires_at: '2027-02-16T00:00:00.000Z' },
      '2027-02-16T00:00:00.000Z',
    ],
    ['an expiry it cannot read', { expires_at: 'soon' }, NOW.toISOString()],
  ])('sets the clock to the moment access ended after %s', async (_, fields, ended) => {
    const id = addUser()
    addSubscription(id, fields)

    const answer = await refreshClock(db, id, NOW)
    expect(clockOf(id)).toBe(ended)
    expect(answer.entitled).toBe(false)
    expect(answer.removeAfter).toBe(new Date(Date.parse(ended) + 90 * 86_400_000).toISOString())
    expect(answer).toEqual(await getEntitlement(db, id, NOW))
  })

  it('clears the clock once a subscription entitles the person', async () => {
    const id = addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' })
    addSubscription(id)

    expect(await refreshClock(db, id, NOW)).toMatchObject({ state: 'paying', removeAfter: null })
    expect(clockOf(id)).toBeNull()
  })
})
