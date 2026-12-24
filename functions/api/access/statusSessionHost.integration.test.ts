// @vitest-environment node
/**
 * The status answer on a session host, through the real middleware over the real migrations, with the clock pinned
 * so the 7-day line is tested to the millisecond. Provider subjects and handles are invented at run time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import type * as EntitlementModule from '#functions/_shared/entitlement/entitlement.ts'
import { createSession, endSession, type Surface } from '#functions/_shared/auth/sessions.ts'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { createExpenseWorld } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getRecommendations } from '#functions/api/recommendations/index.ts'
import { onRequestGet as getStatus } from './status'

vi.mock('#functions/_shared/entitlement/entitlement.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof EntitlementModule>()
  return { ...actual, getEntitlement: vi.fn(actual.getEntitlement) }
})

const NOW = new Date('2027-03-10T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

let sqlite: DatabaseSync
let env: Env
let seq = 0

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  env = withSessionHost(createExpenseWorld(sqlite, sqliteD1(sqlite, newStats())).env)
})

afterEach(() => {
  vi.useRealTimers()
})

function addUser(
  sql: string,
  ...values: (string | null)[]
): number {
  return (sqlite.prepare(`${sql} RETURNING id`).get(...values) as { id: number }).id
}

/** A sign-in with a subject and handle made here; returns both, so a test can look for them in the answer. */
function addSignIn(
  userId: number,
  provider: string,
  addedAt: string,
  first = false,
): { subject: string; handle: string; email: string } {
  seq += 1
  const subject = ['subject', provider, String(seq), String(Math.random()).slice(2)].join('-')
  const handle = ['handle', String(seq)].join('-')
  const email = `${provider}${seq}@example.com`
  sqlite
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, handle, email, is_first, added_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(provider, subject, userId, handle, email, first ? 1 : 0, addedAt, addedAt)
  return { subject, handle, email }
}

async function statusOf(userId: number): Promise<{ status: number; text: string; body: Record<string, unknown> }> {
  const { token } = await createSession(env.DB, { userId, provider: 'google', surface: 'web' })
  const response = await invokeAsSession(getStatus, env, { path: '/api/access/status', token })
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text) as Record<string, unknown> }
}

describe('GET /api/access/status on a session host', () => {
  it('answers every field for someone who has not started a ledger', async () => {
    const id = addUser(
      "INSERT INTO users (email, not_entitled_since, created_at) VALUES ('new@example.com', ?, ?)",
      ago(DAY),
      ago(DAY),
    )
    const first = addSignIn(id, 'apple', ago(DAY), true)

    const { status, body } = await statusOf(id)
    expect(status).toBe(200)
    expect(body).toEqual({
      status: 'allowed',
      via: 'session',
      account: `u${id}`,
      email: 'new@example.com',
      groups: { expenses: true, finance: false, legacy: false, oncall: false },
      entitlement: {
        state: 'lapsed',
        entitled: false,
        until: null,
        renews: false,
        productId: null,
        removeAfter: new Date(NOW.getTime() + 89 * DAY).toISOString(),
        plan: null,
        removalOn: false,
      },
      freeMonth: { state: 'none' },
      isNew: true,
      sessions: 1,
      idleDays: 60,
      signIns: [
        {
          id: first.handle,
          provider: 'apple',
          email: first.email,
          addedAt: ago(DAY),
          first: true,
          recent: false,
        },
      ],
    })
  })

  it('isNew is false for a carried-over row even with welcomed_at empty, and its account is the address', async () => {
    const id = addUser(
      "INSERT INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES ('carried@example.com', 'carried@example.com', 'founding', NULL, ?)",
      ago(DAY),
    )

    const { body } = await statusOf(id)
    expect(body).toMatchObject({
      account: 'carried@example.com',
      isNew: false,
      entitlement: { state: 'free', entitled: true },
    })
  })

  it('isNew is false once the person has started a ledger', async () => {
    const id = addUser('INSERT INTO users (welcomed_at, created_at) VALUES (?, ?)', ago(DAY), ago(DAY))
    expect((await statusOf(id)).body).toMatchObject({ isNew: false, email: null })
  })

  it('names each sign-in by its handle and never by the provider’s subject', async () => {
    const id = addUser('INSERT INTO users (created_at) VALUES (?)', ago(DAY))
    const signIns = [addSignIn(id, 'google', ago(30 * DAY), true), addSignIn(id, 'apple', ago(DAY))]

    const { text, body } = await statusOf(id)
    for (const { subject, handle } of signIns) {
      expect(text).not.toContain(subject)
      expect(text).toContain(handle)
    }
    expect(text).not.toMatch(/subject|"sub"/)
    expect((body.signIns as { id: string }[]).map((s) => s.id)).toEqual(signIns.map((s) => s.handle))
  })

  it('marks exactly one sign-in first, the stored one, whatever the dates say', async () => {
    const id = addUser('INSERT INTO users (created_at) VALUES (?)', ago(DAY))
    addSignIn(id, 'apple', '2027-03-01T00:00:00.000Z')
    addSignIn(id, 'google', '2027-03-01 00:00:00')
    const stored = addSignIn(id, 'review', ago(1), true)

    const signIns = (await statusOf(id)).body.signIns as { id: string; first: boolean }[]
    expect(signIns.filter((s) => s.first).map((s) => s.id)).toEqual([stored.handle])
    expect(signIns[0]?.id).toBe(stored.handle)
  })

  it('recent is never true for the first, and true for any other for exactly 7 days', async () => {
    const id = addUser('INSERT INTO users (created_at) VALUES (?)', ago(DAY))
    const first = addSignIn(id, 'google', ago(1), true)
    const justIn = addSignIn(id, 'apple', ago(7 * DAY - 1))
    const weekOld = addSignIn(id, 'review', ago(7 * DAY))
    const sqliteFormat = addSignIn(id, 'emailed-code', '2027-03-04 12:00:00')
    const unreadable = addSignIn(id, 'other', 'not a date')

    const signIns = (await statusOf(id)).body.signIns as { id: string; recent: boolean }[]
    const recent = Object.fromEntries(signIns.map((s) => [s.id, s.recent]))
    expect(recent).toEqual({
      [first.handle]: false,
      [justIn.handle]: true,
      [weekOld.handle]: false,
      [sqliteFormat.handle]: true,
      [unreadable.handle]: true,
    })
  })

  it('counts the person’s live sessions and no one else’s', async () => {
    const id = addUser('INSERT INTO users (created_at) VALUES (?)', ago(DAY))
    const other = addUser('INSERT INTO users (created_at) VALUES (?)', ago(DAY))
    await createSession(env.DB, { userId: id, provider: 'apple', surface: 'ios' })
    const ended = await createSession(env.DB, { userId: id, provider: 'apple', surface: 'ios' })
    await endSession(env.DB, ended.tokenHash, 'signed-out').run()
    await createSession(env.DB, { userId: id, provider: 'apple', surface: 'ios' }, new Date(NOW.getTime() - 62 * DAY))
    await createSession(env.DB, { userId: other, provider: 'apple', surface: 'ios' })

    expect((await statusOf(id)).body.sessions).toBe(2)
  })

  it('says how long the session that asked may go unused, whatever the person’s others are', async () => {
    const id = addUser('INSERT INTO users (created_at) VALUES (?)', ago(DAY))
    const asked: unknown[] = []
    for (const surface of ['computer', 'web', 'ios'] as const) {
      const { token } = await createSession(env.DB, { userId: id, provider: 'google', surface })
      const response = await invokeAsSession(getStatus, env, { path: '/api/access/status', token })
      asked.push((await response.json<{ idleDays: unknown }>()).idleDays)
    }
    expect(asked).toEqual([7, 60, 60])
  })

  it('leaves the entitlement out when it cannot be read, which the page reads as read-only', async () => {
    const id = addUser("INSERT INTO users (free_reason, created_at) VALUES ('gift', ?)", ago(DAY))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(getEntitlement).mockRejectedValueOnce(new Error('D1_ERROR: no such table: users'))

    const { status, body } = await statusOf(id)
    expect(status).toBe(200)
    expect(body).not.toHaveProperty('entitlement')
    expect(body).toMatchObject({ via: 'session', isNew: true })
  })

  it.each([
    [undefined, false],
    ['1', true],
    [' 1 ', true],
    ['0', false],
    ['true', false],
    ['', false],
  ])('says the daily removal is on only for REMOVE_UNENTITLED %j', async (value, on) => {
    const id = addUser('INSERT INTO users (welcomed_at, created_at) VALUES (?, ?)', ago(DAY), ago(DAY))
    if (value !== undefined) env = { ...env, REMOVE_UNENTITLED: value }
    const { body } = await statusOf(id)
    expect((body.entitlement as { removalOn?: boolean }).removalOn).toBe(on)
  })

  it.each([
    ['com.example.keel.m1,com.example.keel.y1', 'com.example.keel.y1=yearly, com.example.keel.m1=monthly', 'yearly'],
    ['com.example.keel.m1,com.example.keel.y1', 'com.example.keel.m1=monthly', null],
    // Named a plan, but no longer among what Keel sells: the two lists disagree, and no plan is said.
    ['com.example.keel.m1', 'com.example.keel.y1=yearly', null],
    [undefined, undefined, null],
  ])('names the plan of the subscription where both settings say, from %j and %j', async (ids, plans, plan) => {
    const id = addUser('INSERT INTO users (welcomed_at, created_at) VALUES (?, ?)', ago(DAY), ago(DAY))
    sqlite
      .prepare(
        `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
           auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
         VALUES ('2000000000000001', ?, 'Production', 'com.example.keel.y1', 1, ?, 1, 0, ?, ?, ?)`,
      )
      .run(id, new Date(NOW.getTime() + 300 * DAY).toISOString(), ago(DAY), ago(DAY), ago(DAY))
    if (ids !== undefined) env = { ...env, APPLE_PRODUCT_IDS: ids }
    if (plans !== undefined) env = { ...env, APPLE_PRODUCT_PLANS: plans }
    const { body } = await statusOf(id)
    expect(body.entitlement).toMatchObject({ state: 'paying', productId: 'com.example.keel.y1' })
    expect((body.entitlement as { plan?: string | null }).plan).toBe(plan)
  })
})

/** Which of the requests a page makes start a session's days again, through the middleware every request passes. */
describe('what counts as a use of a session', () => {
  const STATUS = '/api/access/status'
  const LIST = '/api/recommendations?limit=50'

  async function limitAfter(
    surface: Surface,
    path: string,
  ) {
    const userId = addUser('INSERT INTO users (welcomed_at, created_at) VALUES (?, ?)', ago(DAY), ago(DAY))
    const { token, tokenHash } = await createSession(env.DB, { userId, provider: 'google', surface })
    vi.setSystemTime(new Date(NOW.getTime() + 3 * DAY))
    const handler = path === LIST ? getRecommendations : getStatus
    expect((await invokeAsSession(handler, env, { path, token })).status).toBe(200)
    const { idle_expires_at } = sqlite
      .prepare('SELECT idle_expires_at FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { idle_expires_at: string }
    return Math.floor((Date.parse(idle_expires_at) - Date.now()) / DAY)
  }

  it.each<[Surface, string, number]>([
    ['computer', STATUS, 7],
    ['computer', `${STATUS}?unattended`, 4],
    ['computer', LIST, 4],
    ['web', `${STATUS}?unattended`, 61],
    ['web', LIST, 61],
    ['ios', LIST, 61],
  ])('on the third day of a %s session, %s leaves it %i days', async (surface, path, days) => {
    expect(await limitAfter(surface, path)).toBe(days)
  })
})
