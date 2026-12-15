// The second half of who may still capture: a key's owner off the allow-list is accepted when the person the owner
// names is entitled. Over the real migrations, with the people inserted here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { revokeAccessByEmail } from '#functions/_shared/access/accessService.ts'
import { createD1AccessRepository } from '#functions/_shared/adapters/d1AccessRepository.ts'
import { createD1CaptureRepository } from '#functions/_shared/adapters/d1CaptureRepository.ts'
import { mintCaptureKey } from '#src/domain/capture/index.ts'
import type { MintedCaptureKey } from '#src/domain/capture/index.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import type { SqliteD1Stats } from '#src/testing/sqliteD1.ts'
import type { CaptureEnv } from './env'
import { handleCapture } from './handle'
import worker from './index'

// Not the address the migrated test database already carries over, so this owner starts with no person row.
const OWNER = 'listed@example.com'
const NOW = new Date('2026-11-03T08:45:00.000Z')
const PUSH = {
  source: 'iberia',
  title: 'Compra realizada',
  body: 'Shop Example *4321 33,40 EUR',
  date: '2026-11-03T09:41:07+01:00',
}
// getEntitlement reads the real clock, so a subscription is dated well clear of today either way.
const LONG_AGO = '2001-01-01T00:00:00.000Z'
const FAR_AHEAD = '2099-01-01T00:00:00.000Z'

let db: DatabaseSync
let stats: SqliteD1Stats
let env: CaptureEnv

const repos = () => ({ captures: createD1CaptureRepository(env), access: createD1AccessRepository(env) })
const send = (key: string) => handleCapture(request(key), env, { ...repos(), now: () => NOW })
const shape = async (res: Response) => JSON.stringify([res.status, await res.text(), [...res.headers].sort()])
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

function request(key: string): Request {
  return new Request('https://capture.example.test/capture', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(PUSH),
  })
}

async function keyFor(owner: string): Promise<MintedCaptureKey> {
  const key = await mintCaptureKey()
  await repos().captures.createKey({
    keyId: key.keyId,
    owner,
    label: 'Phone',
    secretHash: key.secretHash,
    createdAt: NOW.toISOString(),
  })
  return key
}

/** A person who signed up through the app, keyed `u<id>`. */
function addPerson(columns: { free_reason?: string; legacy_owner?: string } = {}): { id: number; owner: string } {
  const { id } = db
    .prepare(
      "INSERT INTO users (legacy_owner, email, free_reason, created_at) VALUES (?, 'p@example.com', ?, '2026-10-01') RETURNING id",
    )
    .get(columns.legacy_owner ?? null, columns.free_reason ?? null) as { id: number }
  return { id, owner: columns.legacy_owner ?? `u${id}` }
}

function addSubscription(
  userId: number,
  expiresAt: string,
): void {
  db.prepare(
    `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
       auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
     VALUES (?, ?, 'Production', 'monthly', 1, ?, 1, 0, ?, ?, ?)`,
  ).run(`t${userId}`, userId, expiresAt, LONG_AGO, LONG_AGO, LONG_AGO)
}

/** The env with every statement that names one of `tables` failing, as a database that lost them would. */
function failing(...tables: string[]): CaptureEnv {
  return failingOn(new RegExp(`\\b(${tables.join('|')})\\b`))
}

function failingOn(statement: RegExp): CaptureEnv {
  const real = env.DB
  const DB = {
    prepare: (sql: string) => {
      if (statement.test(sql)) throw new Error('D1_ERROR: no such table')
      return real.prepare(sql)
    },
    batch: (statements: D1PreparedStatement[]) => real.batch(statements),
  } as unknown as D1Database
  return { ...env, DB }
}

/** What every refused key gets: the answer for a key nobody has. */
async function wrongKey(): Promise<string> {
  return shape(await send(`xpk_${'a'.repeat(16)}_${'b'.repeat(64)}`))
}

beforeEach(async () => {
  db = migratedDatabase()
  stats = newStats()
  env = { DB: sqliteD1(db, stats), OWNER_EMAIL: OWNER, CAPTURE_REPLAY_SECRET: 'replay-secret' }
  await repos().access.grantAccess(OWNER, OWNER)
})

describe('an owner off the allow-list', () => {
  it('is accepted when free', async () => {
    const free = addPerson({ free_reason: 'founding' })
    const res = await send((await keyFor(free.owner)).key)
    expect(res.status).toBe(200)
    expect(count('capture_events')).toBe(1)
  })

  it('is accepted while paying', async () => {
    const paying = addPerson()
    addSubscription(paying.id, FAR_AHEAD)
    expect((await send((await keyFor(paying.owner)).key)).status).toBe(200)
  })

  it('is accepted for a ledger carried over under an address, by its free mark', async () => {
    const carried = addPerson({ legacy_owner: 'carried@example.com', free_reason: 'founding' })
    expect((await send((await keyFor(carried.owner)).key)).status).toBe(200)
  })

  it.each([
    ['who never subscribed', () => addPerson().owner],
    [
      'whose subscription ended',
      () => {
        const lapsed = addPerson()
        addSubscription(lapsed.id, LONG_AGO)
        return lapsed.owner
      },
    ],
    ['with no person row, approved by address after the people were carried over', () => 'later@example.com'],
    ['with no person row, keyed by a number nobody has', () => 'u999'],
    [
      'whose number names a carried-over row',
      () => `u${addPerson({ legacy_owner: 'c@example.com', free_reason: 'founding' }).id}`,
    ],
  ])('gets the same bytes as a wrong key when %s', async (_name, owner) => {
    const expected = await wrongKey()
    const key = await keyFor(owner())
    expect(await shape(await send(key.key))).toBe(expected)
    expect(count('capture_events') + count('capture_counters')).toBe(0)
  })

  it('is refused once the person is removed, though the key is still there', async () => {
    const person = addPerson({ free_reason: 'founding' })
    const key = await keyFor(person.owner)
    expect((await send(key.key)).status).toBe(200)
    db.prepare('DELETE FROM users WHERE id = ?').run(person.id)
    expect(await shape(await send(key.key))).toBe(await wrongKey())
  })

  it.each([['users'], ['apple_subscriptions']])(
    'throws, never refusing or accepting, when reading %s fails',
    async (table) => {
      const key = await keyFor(addPerson().owner)
      env = failing(table)
      await expect(send(key.key)).rejects.toThrow('no such table')
      expect(count('capture_events')).toBe(0)
    },
  )

  it('turns a failed entitlement read into the Worker’s fixed 500, not its 401', async () => {
    const key = await keyFor(addPerson().owner)
    env = failing('apple_subscriptions')
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const res = await worker.fetch(request(key.key), env, { waitUntil: () => undefined } as unknown as ExecutionContext)
    log.mockRestore()
    expect([res.status, await res.text()]).toEqual([500, '{"error":"server error"}'])
  })
})

describe('the owner on the allow-list', () => {
  it('is accepted with no person row', async () => {
    expect((await send((await keyFor(OWNER)).key)).status).toBe(200)
  })

  it('is accepted with a person row that is not entitled', async () => {
    addPerson({ legacy_owner: OWNER })
    expect((await send((await keyFor(OWNER)).key)).status).toBe(200)
  })

  it('is accepted with every read of the new tables failing, so it never asks them', async () => {
    const key = await keyFor(OWNER)
    env = failing('users', 'apple_subscriptions')
    expect((await send(key.key)).status).toBe(200)
  })

  it('is accepted with the new tables gone', async () => {
    const key = await keyFor(OWNER)
    db.exec('DROP TABLE apple_subscriptions; DROP TABLE user_identities; DROP TABLE sessions; DROP TABLE users')
    expect((await send(key.key)).status).toBe(200)
  })
})

// The Worker's older tests of taking an owner off the allow-list use owners with no person row. A carried-over person
// has a free one, so for them it is Revoke deleting their keys that stops capture, not the allow-list.
describe('a carried-over person taken off the allow-list', () => {
  const CARRIED = 'carried@example.com'
  let key: MintedCaptureKey
  beforeEach(async () => {
    await repos().access.grantAccess(CARRIED, OWNER)
    await repos().access.grantGroup(CARRIED, 'expenses', OWNER)
    addPerson({ legacy_owner: CARRIED, free_reason: 'founding' })
    key = await keyFor(CARRIED)
  })
  const revoke = () => revokeAccessByEmail({ repo: createD1AccessRepository(env), env }, CARRIED, OWNER)

  it('is stopped by Revoke, which deletes their keys', async () => {
    await revoke()
    expect(await shape(await send(key.key))).toBe(await wrongKey())
  })

  it('keeps capturing after a Revoke whose purge failed, until Revoke runs again', async () => {
    const real = env
    env = failingOn(/DELETE FROM capture_keys/)
    await expect(revoke()).rejects.toThrow()
    env = real
    expect((await send(key.key)).status).toBe(200)
    await revoke()
    expect(await shape(await send(key.key))).toBe(await wrongKey())
  })

  it('keeps capturing after the allow-list is changed by hand', async () => {
    db.prepare("UPDATE allowed_users SET status = 'revoked' WHERE email = ?").run(CARRIED)
    expect((await send(key.key)).status).toBe(200)
  })
})
