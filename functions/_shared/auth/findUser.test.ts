// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { findOrCreateUser, type VouchedSignIn } from './findUser'

const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 0))
const LATER = new Date(Date.UTC(2027, 0, 5, 9, 30, 0))
const CARRIED = 'owner@example.com'
// Built at run time: a secret scanner reads a literal token-shaped string as a live secret.
const REFRESH = ['refresh', 'token', 'from', 'apple'].join('.')

let sqlite: DatabaseSync
let db: D1Database
let statements: string[]
/** The people the migrations' seed leaves, the carried-over one among them. */
let seeded: number

beforeEach(() => {
  sqlite = migratedDatabase()
  const d1 = sqliteD1(sqlite)
  statements = []
  db = {
    prepare: (sql: string) => {
      statements.push(sql)
      return d1.prepare(sql)
    },
    batch: (list: D1PreparedStatement[]) => d1.batch(list),
  } as unknown as D1Database
  sqlite
    .prepare(
      "INSERT OR IGNORE INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES (?, ?, 'founding', '2026-01-01', '2026-01-01')",
    )
    .run(CARRIED, CARRIED)
  seeded = users().length
})

const google = (over: Partial<VouchedSignIn> = {}): VouchedSignIn => ({
  provider: 'google',
  subject: '100000000000000000001',
  email: 'new.person@example.com',
  emailIsRelay: false,
  appleTeamId: null,
  refreshToken: null,
  ...over,
})

const apple = (over: Partial<VouchedSignIn> = {}): VouchedSignIn => ({
  provider: 'apple',
  subject: '000001.test.0001',
  email: 'hidden.relay@example.com',
  emailIsRelay: true,
  appleTeamId: 'TESTTEAM01',
  refreshToken: REFRESH,
  ...over,
})

const users = () => sqlite.prepare('SELECT * FROM users ORDER BY id').all()
const identities = () => sqlite.prepare('SELECT * FROM user_identities ORDER BY added_at, provider').all()
const everything = () => ({ users: users(), identities: identities() })

describe('a sign-in nobody has used before', () => {
  it('is a new person, with this sign-in as their first, created together', async () => {
    const found = await findOrCreateUser(db, google(), NOW)
    expect(found.kind).toBe('created')
    const userId = (found as { userId: number }).userId
    expect(users().at(-1)).toEqual({
      id: userId,
      legacy_owner: null,
      email: 'new.person@example.com',
      free_reason: null,
      not_entitled_since: NOW.toISOString(),
      welcomed_at: null,
      created_at: NOW.toISOString(),
    })
    const [identity] = identities() as Array<Record<string, unknown>>
    expect(identity).toMatchObject({
      provider: 'google',
      subject: '100000000000000000001',
      user_id: userId,
      email: 'new.person@example.com',
      email_is_relay: 0,
      apple_team_id: null,
      apple_refresh_token: null,
      is_first: 1,
      added_at: NOW.toISOString(),
      last_used_at: NOW.toISOString(),
    })
    expect(identity?.handle).toMatch(/^[A-Za-z0-9_-]{22}$/)
  })

  it('from Apple keeps the team, the relay mark and the refresh token', async () => {
    await findOrCreateUser(db, apple(), NOW)
    expect(identities()[0]).toMatchObject({
      provider: 'apple',
      email_is_relay: 1,
      apple_team_id: 'TESTTEAM01',
      apple_refresh_token: REFRESH,
      is_first: 1,
    })
  })

  it('without an address still makes a person, with no address', async () => {
    const found = await findOrCreateUser(db, apple({ email: null }), NOW)
    expect(found.kind).toBe('created')
    expect(users().at(-1)).toMatchObject({ email: null })
  })

  it('gives each person a handle of their own', async () => {
    await findOrCreateUser(db, google(), NOW)
    await findOrCreateUser(db, google({ subject: '100000000000000000002' }), NOW)
    const handles = identities().map((row) => (row as { handle: string }).handle)
    expect(new Set(handles).size).toBe(2)
  })

  it('never joins two people because their addresses match', async () => {
    const a = await findOrCreateUser(db, google(), NOW)
    const b = await findOrCreateUser(db, google({ subject: '100000000000000000002' }), NOW)
    const c = await findOrCreateUser(db, apple({ email: 'new.person@example.com', emailIsRelay: false }), NOW)
    expect(new Set([a, b, c].map((found) => (found as { userId: number }).userId)).size).toBe(3)
    expect([a.kind, b.kind, c.kind]).toEqual(['created', 'created', 'created'])
  })

  it('arriving twice at once makes one person', async () => {
    const [a, b] = await Promise.all([findOrCreateUser(db, google(), NOW), findOrCreateUser(db, google(), NOW)])
    expect(users()).toHaveLength(seeded + 1)
    expect(identities()).toHaveLength(1)
    expect([a.kind, b.kind].sort()).toEqual(['created', 'found'])
    expect((a as { userId: number }).userId).toBe((b as { userId: number }).userId)
  })

  it('passes on a failure that is not the race, having created nobody', async () => {
    const d1 = sqliteD1(sqlite)
    const failing = {
      prepare: (sql: string) => d1.prepare(sql),
      batch: () => Promise.reject(new Error('D1 is unavailable')),
    } as unknown as D1Database
    await expect(findOrCreateUser(failing, google(), NOW)).rejects.toThrow('D1 is unavailable')
    expect(users()).toHaveLength(seeded)
  })
})

describe('a sign-in already on file', () => {
  it('is its person, with the address and last use brought up to date and nothing created', async () => {
    const created = await findOrCreateUser(db, google(), NOW)
    const found = await findOrCreateUser(db, google({ email: 'changed@example.com' }), LATER)
    expect(found).toEqual({ kind: 'found', userId: (created as { userId: number }).userId })
    expect(users()).toHaveLength(seeded + 1)
    expect(identities()[0]).toMatchObject({
      email: 'changed@example.com',
      is_first: 1,
      added_at: NOW.toISOString(),
      last_used_at: LATER.toISOString(),
    })
    expect(users().at(-1)).toMatchObject({ email: 'changed@example.com' })
  })

  it('from Apple without an address keeps the address, relay mark and refresh token it had', async () => {
    await findOrCreateUser(db, apple(), NOW)
    await findOrCreateUser(db, apple({ email: null, emailIsRelay: false, refreshToken: null }), LATER)
    expect(identities()[0]).toMatchObject({
      email: 'hidden.relay@example.com',
      email_is_relay: 1,
      apple_refresh_token: REFRESH,
      last_used_at: LATER.toISOString(),
    })
    expect(users().at(-1)).toMatchObject({ email: 'hidden.relay@example.com' })
  })

  it('is found by the provider’s id even when its address is now a carried-over ledger’s', async () => {
    const created = await findOrCreateUser(db, google(), NOW)
    const found = await findOrCreateUser(db, google({ email: CARRIED }), LATER)
    expect(found).toEqual({ kind: 'found', userId: (created as { userId: number }).userId })
  })

  it('is told apart from the same id at the other provider', async () => {
    const a = await findOrCreateUser(db, google({ subject: 'same-id' }), NOW)
    const b = await findOrCreateUser(db, apple({ subject: 'same-id' }), NOW)
    expect((a as { userId: number }).userId).not.toBe((b as { userId: number }).userId)
  })
})

describe('an address that is a carried-over ledger’s key', () => {
  it('is refused from Google, however it is written, and nothing is written', async () => {
    const before = everything()
    for (const signIn of [google({ email: CARRIED }), google({ email: ' Owner@Example.COM ' })]) {
      statements.length = 0
      expect(await findOrCreateUser(db, signIn, NOW), signIn.email ?? '').toEqual({
        kind: 'refused',
        why: 'needs-help',
      })
      expect(
        statements.every((sql) => /^\s*SELECT\b/i.test(sql)),
        signIn.email ?? '',
      ).toBe(true)
    }
    expect(everything()).toEqual(before)
  })

  it('from Apple is a new person with a ledger of their own, and the carried-over one is left as it was', async () => {
    const carried = users()[seeded - 1]
    for (const email of [CARRIED, ' Owner@Example.COM ']) {
      const found = await findOrCreateUser(
        db,
        apple({ subject: `apple-${email.length}`, email, emailIsRelay: false }),
        NOW,
      )
      expect(found.kind, email).toBe('created')
      expect(users().at(-1), email).toMatchObject({
        id: (found as { userId: number }).userId,
        legacy_owner: null,
        welcomed_at: null,
      })
    }
    expect(users()).toHaveLength(seeded + 2)
    expect(users()[seeded - 1]).toEqual(carried)
    expect(identities().every((row) => (row as { user_id: number }).user_id > seeded)).toBe(true)
  })

  it('is not matched by an address that only contains it, or by a person who is not carried over', async () => {
    expect((await findOrCreateUser(db, google({ email: `x${CARRIED}` }), NOW)).kind).toBe('created')
    expect((await findOrCreateUser(db, google({ subject: 'other', email: 'new.person@example.com' }), NOW)).kind).toBe(
      'created',
    )
  })
})
