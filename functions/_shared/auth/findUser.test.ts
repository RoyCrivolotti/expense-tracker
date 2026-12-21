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
  emailVerified: true,
  hostedDomain: null,
  emailIsRelay: false,
  appleTeamId: null,
  refreshToken: null,
  ...over,
})

const apple = (over: Partial<VouchedSignIn> = {}): VouchedSignIn => ({
  provider: 'apple',
  subject: '000001.test.0001',
  email: 'hidden.relay@example.com',
  emailVerified: true,
  hostedDomain: null,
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
      terms_version: null,
      free_month_began_at: null,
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

// Gmail does not allow `_` in an address, so nobody can hold these. Built at run time because the privacy check refuses
// any literal Gmail address, which would be someone's.
const gmail = (name: string) => [name, 'gmail.com'].join('@')
const GMAIL_OWNER = gmail('owner_example')
/** A key with a `k` in it, for the one non-ASCII letter that lowercases to an ASCII one (the Kelvin sign). */
const KEEL_OWNER = gmail('keel_owner')
/** Two carried-over keys that only look like Gmail ones: Google is not authoritative for either. */
const LOOKALIKES = [['owner_example', 'xgmail.com'].join('@'), ['owner_example', 'gmail.com.example.com'].join('@')]
const CARRIED_KEYS = [GMAIL_OWNER, KEEL_OWNER, ...LOOKALIKES]
const CLAIMER = '100000000000000000009'
const STRANGER = '100000000000000000008'

/** The carried-over people this file seeds, by key, read after the seed. */
const carriedId = (key: string) =>
  (sqlite.prepare('SELECT id FROM users WHERE legacy_owner = ?').get(key) as { id: number }).id

function seedCarried(): void {
  for (const key of CARRIED_KEYS) {
    sqlite
      .prepare(
        "INSERT INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES (?, ?, 'founding', '2026-01-01', '2026-01-01')",
      )
      .run(key, key)
  }
}

/** Both carried-over ledgers already claimed: the Gmail one by `CLAIMER`, the other through its Workspace domain. */
function claimBoth(): void {
  const attach = sqlite.prepare(
    `INSERT INTO user_identities (provider, subject, user_id, handle, email, is_first, added_at, last_used_at)
     VALUES ('google', ?, ?, ?, ?, 1, '2026-06-01', '2026-06-01')`,
  )
  attach.run(CLAIMER, carriedId(GMAIL_OWNER), 'handle-claimer-000000', GMAIL_OWNER)
  attach.run('100000000000000000007', carriedId(CARRIED), 'handle-workspace-0000', CARRIED)
}

type Expected =
  { claims: string } | { refused: 'needs-help' | 'different-account' } | { found: string } | 'a new person'

interface Case {
  name: string
  start: 'unclaimed' | 'claimed'
  signIn: VouchedSignIn
  expected: Expected
}

const CASES: Case[] = [
  {
    name: 'a verified Gmail address equal to a carried-over key claims it',
    start: 'unclaimed',
    signIn: google({ subject: CLAIMER, email: GMAIL_OWNER }),
    expected: { claims: GMAIL_OWNER },
  },
  {
    name: 'the same address in mixed case with spaces around it claims it',
    start: 'unclaimed',
    signIn: google({ subject: CLAIMER, email: ` ${['Owner_Example', 'GMail.COM'].join('@')} ` }),
    expected: { claims: GMAIL_OWNER },
  },
  {
    name: 'the same address unverified is refused',
    start: 'unclaimed',
    signIn: google({ subject: CLAIMER, email: GMAIL_OWNER, emailVerified: false }),
    expected: { refused: 'needs-help' },
  },
  {
    name: 'a non-Gmail address without a Workspace domain is refused',
    start: 'unclaimed',
    signIn: google({ email: CARRIED }),
    expected: { refused: 'needs-help' },
  },
  {
    name: 'the same with an empty Workspace domain is refused',
    start: 'unclaimed',
    signIn: google({ email: CARRIED, hostedDomain: '' }),
    expected: { refused: 'needs-help' },
  },
  ...LOOKALIKES.map((key): Case => ({
    name: `an address that only looks like Gmail is refused (${key.split('@')[1] ?? ''})`,
    start: 'unclaimed',
    signIn: google({ email: key }),
    expected: { refused: 'needs-help' },
  })),
  {
    name: 'a non-Gmail address with a Workspace domain claims it',
    start: 'unclaimed',
    signIn: google({ email: ' OWNER@example.com', hostedDomain: 'example.com' }),
    expected: { claims: CARRIED },
  },
  {
    name: 'the same with a Workspace domain, unverified, is refused',
    start: 'unclaimed',
    signIn: google({ email: CARRIED, hostedDomain: 'example.com', emailVerified: false }),
    expected: { refused: 'needs-help' },
  },
  {
    name: 'another Google account presenting a claimed Gmail address is refused',
    start: 'claimed',
    signIn: google({ subject: STRANGER, email: GMAIL_OWNER }),
    expected: { refused: 'different-account' },
  },
  {
    name: 'another Google account presenting a claimed Workspace address is refused',
    start: 'claimed',
    signIn: google({ subject: STRANGER, email: CARRIED, hostedDomain: 'example.com' }),
    expected: { refused: 'different-account' },
  },
  {
    name: 'the claiming account comes back with another address and is found by its id',
    start: 'claimed',
    signIn: google({ subject: CLAIMER, email: 'changed@example.com' }),
    expected: { found: GMAIL_OWNER },
  },
  {
    name: 'Apple with a carried-over Gmail address is a new person',
    start: 'unclaimed',
    signIn: apple({ email: GMAIL_OWNER, emailIsRelay: false }),
    expected: 'a new person',
  },
  {
    name: 'Apple with a claimed Gmail address is a new person',
    start: 'claimed',
    signIn: apple({ email: GMAIL_OWNER, emailIsRelay: false }),
    expected: 'a new person',
  },
  {
    name: 'Apple with a carried-over Workspace address is a new person',
    start: 'unclaimed',
    signIn: apple({ email: CARRIED, emailIsRelay: false }),
    expected: 'a new person',
  },
  {
    name: 'an unknown Gmail address is a new person',
    start: 'unclaimed',
    signIn: google({ email: gmail('someone_else') }),
    expected: 'a new person',
  },
  {
    name: 'an unknown address without a Workspace domain is a new person',
    start: 'unclaimed',
    signIn: google({ email: 'new.person@example.com' }),
    expected: 'a new person',
  },
  ...[
    ['the Kelvin sign, which lowercases to k', ['\u212Aeel_owner', 'gmail.com'].join('@')],
    ['a fullwidth k, which Unicode normalising would make k', ['\uFF4Beel_owner', 'gmail.com'].join('@')],
    ['a no-break space around the address, which trimming would drop', `\u00A0${KEEL_OWNER}\u3000`],
  ].map(([what, email]): Case => ({
    name: `an address that is a carried-over key only by Unicode folding is a new person (${what ?? ''})`,
    start: 'unclaimed',
    signIn: google({ email: email ?? '' }),
    expected: 'a new person',
  })),
  {
    name: 'an address that only contains a carried-over key is a new person',
    start: 'unclaimed',
    signIn: google({ email: `x${GMAIL_OWNER}` }),
    expected: 'a new person',
  },
]

describe('a carried-over ledger’s address', () => {
  beforeEach(seedCarried)

  it.each(CASES)('$name', async ({ start, signIn, expected }) => {
    if (start === 'claimed') claimBoth()
    const before = everything()
    statements.length = 0
    const found = await findOrCreateUser(db, signIn, NOW)

    if (typeof expected === 'object' && 'refused' in expected) {
      expect(found).toEqual({ kind: 'refused', why: expected.refused })
      expect(statements.every((sql) => /^\s*SELECT\b/i.test(sql))).toBe(true)
      expect(everything()).toEqual(before)
      return
    }
    if (typeof expected === 'object' && 'found' in expected) {
      expect(found).toEqual({ kind: 'found', userId: carriedId(expected.found) })
      expect(users()).toHaveLength(before.users.length)
      return
    }
    if (expected === 'a new person') {
      expect(found.kind).toBe('created')
      const userId = (found as { userId: number }).userId
      expect(users()).toHaveLength(before.users.length + 1)
      expect(users().at(-1)).toMatchObject({ id: userId, legacy_owner: null, welcomed_at: null })
      expect(identities()).toHaveLength(before.identities.length + 1)
      expect(identities().filter((row) => (row as { user_id: number }).user_id === userId)).toHaveLength(1)
      return
    }
    const userId = carriedId(expected.claims)
    expect(found).toEqual({ kind: 'claimed', userId })
    expect(users()).toHaveLength(before.users.length)
    expect(users().find((row) => (row as { id: number }).id === userId)).toMatchObject({
      legacy_owner: expected.claims,
      free_reason: 'founding',
    })
    expect(identities()).toEqual([
      expect.objectContaining({
        provider: 'google',
        subject: signIn.subject,
        user_id: userId,
        email: signIn.email,
        is_first: 1,
        added_at: NOW.toISOString(),
        last_used_at: NOW.toISOString(),
      }),
    ])
  })
})

describe('claiming a carried-over ledger', () => {
  beforeEach(seedCarried)

  it('happens once: from then on the account is found by its id, whatever address its token carries', async () => {
    const claimed = await findOrCreateUser(db, google({ subject: CLAIMER, email: GMAIL_OWNER }), NOW)
    expect(claimed).toEqual({ kind: 'claimed', userId: carriedId(GMAIL_OWNER) })
    for (const email of ['changed@example.com', CARRIED, gmail('someone_else')]) {
      expect(await findOrCreateUser(db, google({ subject: CLAIMER, email }), LATER), email).toEqual({
        kind: 'found',
        userId: carriedId(GMAIL_OWNER),
      })
    }
    expect(identities()).toHaveLength(1)
    expect(users()).toHaveLength(seeded + CARRIED_KEYS.length)
  })

  it('by two Google accounts at once: one wins, and the other is refused and creates nothing', async () => {
    const [a, b] = await Promise.all([
      findOrCreateUser(db, google({ subject: CLAIMER, email: GMAIL_OWNER }), NOW),
      findOrCreateUser(db, google({ subject: STRANGER, email: GMAIL_OWNER }), NOW),
    ])
    expect([a, b]).toEqual([
      { kind: 'claimed', userId: carriedId(GMAIL_OWNER) },
      { kind: 'refused', why: 'different-account' },
    ])
    expect(identities()).toEqual([expect.objectContaining({ subject: CLAIMER, is_first: 1 })])
    expect(users()).toHaveLength(seeded + CARRIED_KEYS.length)
  })

  it('by the same account twice at once claims once, and the second finds it', async () => {
    const [a, b] = await Promise.all([
      findOrCreateUser(db, google({ subject: CLAIMER, email: GMAIL_OWNER }), NOW),
      findOrCreateUser(db, google({ subject: CLAIMER, email: GMAIL_OWNER }), NOW),
    ])
    expect([a, b]).toEqual([
      { kind: 'claimed', userId: carriedId(GMAIL_OWNER) },
      { kind: 'found', userId: carriedId(GMAIL_OWNER) },
    ])
    expect(identities()).toHaveLength(1)
  })

  it('passes on a failure that is not a race, having attached nothing', async () => {
    const d1 = sqliteD1(sqlite)
    const unavailable = () => Promise.reject(new Error('D1 is unavailable'))
    const failing = {
      prepare: (sql: string) => (/^\s*INSERT\b/i.test(sql) ? { bind: () => ({ run: unavailable }) } : d1.prepare(sql)),
    } as unknown as D1Database
    await expect(findOrCreateUser(failing, google({ subject: CLAIMER, email: GMAIL_OWNER }), NOW)).rejects.toThrow(
      'D1 is unavailable',
    )
    expect(identities()).toEqual([])
  })
})
