// @vitest-environment node
/**
 * The daily sweep's way of removing somebody (`{ way: 'schedule' }`), over the real migrations. `removeUser` asks the
 * sweep's rules again by itself, whatever the sweep's query and checks found, and undoes the batch when anything the
 * sweep read has changed by the time it runs. Each case fails with the line that stops it taken out.
 */
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { isGuardFailure } from '../batchGuard'
import type { Env } from '../env'
import { everything, seedPerson, seedSubscription } from '../testing/peopleKit'
import { photoBucket } from '../testing/peopleLedger'
import { TEST_NOTE_KEY } from '../testing/invokeAsSession'
import { RemovalRefused } from './removalRefused'
import { removeUser, type RemovalWay, type RunBatch } from './removeUser'
import type { SweepRead } from './scheduledRemoval'

/** Signed up through the app; their clock started on the 5th of January 2027 (`seedPerson`). */
const BEN = { id: 7, email: 'ben@example.com' }
const CLEO = { id: 70, email: 'cleo@example.com', free: 'family' }
const ANA = { id: 3, legacyOwner: 'ana@example.com' }
const REVIEWER = { id: 9, email: 'reviewer@example.com' }
/** Well past Ben's 90 days. */
const AT = '2027-06-01T00:00:00.000Z'

let sqlite: DatabaseSync
let env: Env
let run: RunBatch

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  sqlite = migratedDatabase()
  sqlite.exec('DELETE FROM settings; DELETE FROM users')
  const bucket = photoBucket()
  for (const [person, n] of [
    [ANA, 3],
    [BEN, 4],
    [REVIEWER, 6],
    [CLEO, 5],
  ] as const) {
    seedPerson(sqlite, bucket, person, n)
  }
  sqlite
    .prepare("UPDATE user_identities SET provider = 'review' WHERE user_id = ? AND provider = 'apple'")
    .run(REVIEWER.id)
  sqlite
    .prepare("UPDATE users SET not_entitled_since = '2027-01-01T00:00:00.000Z' WHERE id IN (?, ?)")
    .run(ANA.id, CLEO.id)
  env = {
    DB: sqliteD1(sqlite),
    RECEIPTS: bucket.bucket,
    OWNER_EMAIL: 'owner@example.com',
    FREE_MONTH_NOTE_KEY: TEST_NOTE_KEY,
    REMOVE_UNENTITLED: '1',
  }
  run = (statements) => env.DB.batch(statements)
})

/** What the sweep would read of `id` at `at`. */
function readOf(
  id: number,
  at = AT,
): SweepRead {
  const one = (sql: string) => (sqlite.prepare(sql).get(id) as { n: number | string | null }).n
  return {
    readAt: at,
    notEntitledSince: String(one('SELECT not_entitled_since AS n FROM users WHERE id = ?')),
    freeMonthBeganAt: one('SELECT free_month_began_at AS n FROM users WHERE id = ?') as string | null,
    subscriptions: Number(one('SELECT COUNT(*) AS n FROM apple_subscriptions WHERE user_id = ?')),
    tags: Number(one('SELECT COUNT(*) AS n FROM store_tokens WHERE user_id = ?')),
    signIns: sqlite
      .prepare('SELECT provider, subject FROM user_identities WHERE user_id = ? ORDER BY provider, subject')
      .all(id) as { provider: string; subject: string }[],
  }
}

const scheduled = (
  id: number,
  at = AT,
): RemovalWay => ({ way: 'schedule', read: readOf(id, at) })
const exists = (id: number) => sqlite.prepare('SELECT 1 FROM users WHERE id = ?').get(id) !== undefined
const errorOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (e: unknown) => e,
  )

async function refuses(
  id: number,
  how: RemovalWay,
  why: string,
): Promise<void> {
  const before = everything(sqlite)
  const never = vi.fn(run)
  expect(await errorOf(removeUser(env, id, how, never))).toMatchObject({ name: 'RemovalRefused', why })
  expect(never).not.toHaveBeenCalled()
  expect(everything(sqlite)).toEqual(before)
}

describe('the sweep’s rules, asked again inside removeUser', () => {
  it('removes a person whose 90 days are over, when nothing has changed', async () => {
    await removeUser(env, BEN.id, scheduled(BEN.id), run)
    expect(exists(BEN.id)).toBe(false)
  })

  it.each(['', '0', 'true', ' yes '])('with REMOVE_UNENTITLED %j nobody is removed', async (value) => {
    env = { ...env, REMOVE_UNENTITLED: value }
    await refuses(BEN.id, scheduled(BEN.id), 'switched-off')
  })

  it('never a free person, whatever the sweep read', async () => {
    await refuses(CLEO.id, scheduled(CLEO.id), 'free')
  })

  it('never a ledger carried over from the old address', async () => {
    await refuses(ANA.id, scheduled(ANA.id), 'carried-over')
  })

  it('never the review account', async () => {
    await refuses(REVIEWER.id, scheduled(REVIEWER.id), 'review')
  })

  it('never before the 90 days are over at the moment the sweep read them', async () => {
    await refuses(BEN.id, scheduled(BEN.id, '2027-04-04T00:00:00.000Z'), 'not-due')
    await refuses(BEN.id, scheduled(BEN.id, 'not a date'), 'not-due')
  })

  it('never somebody with access', async () => {
    seedSubscription(sqlite, BEN.id, '2000000000009999', {
      status: 1,
      autoRenew: 0,
      expires: '2027-07-01T00:00:00.000Z',
    })
    await refuses(BEN.id, scheduled(BEN.id), 'not-due')
  })

  it('never while Apple may still charge them', async () => {
    seedSubscription(sqlite, BEN.id, '2000000000009999', {
      status: 3,
      autoRenew: 1,
      expires: '2027-01-02T00:00:00.000Z',
    })
    await refuses(BEN.id, scheduled(BEN.id), 'renewing')
  })
})

describe('something changes between the sweep’s read and the batch: nothing is removed', () => {
  const CHANGES: [string, () => void][] = [
    [
      'the clock moved',
      () => sqlite.prepare("UPDATE users SET not_entitled_since = '2027-05-01T00:00:00.000Z' WHERE id = 7").run(),
    ],
    ['a free mark was given', () => sqlite.prepare("UPDATE users SET free_reason = 'family' WHERE id = 7").run()],
    [
      'their free month began',
      () => sqlite.prepare(`UPDATE users SET free_month_began_at = '${AT}' WHERE id = 7`).run(),
    ],
    ['a purchase was claimed', () => seedSubscription(sqlite, BEN.id, '2000000000009998', { status: 2, autoRenew: 0 })],
    [
      'Apple’s answer was written',
      () =>
        sqlite
          .prepare("UPDATE apple_subscriptions SET checked_at = '2027-06-01T00:00:00.001Z' WHERE user_id = 7")
          .run(),
    ],
    [
      'a purchase that renews was bound',
      () => sqlite.prepare('UPDATE apple_subscriptions SET status = 1, auto_renew = 1 WHERE user_id = 7').run(),
    ],
    [
      'a tag was made',
      () =>
        sqlite.prepare(`INSERT INTO store_tokens (token, user_id, created_at) VALUES ('tag-new', 7, '${AT}')`).run(),
    ],
    [
      'a Google sign-in was linked',
      () =>
        sqlite
          .prepare(
            `INSERT INTO user_identities (provider, subject, user_id, handle, added_at, last_used_at)
             VALUES ('google', 'subject-linked', 7, 'handle-linked', '${AT}', '${AT}')`,
          )
          .run(),
    ],
    ['a sign-in was ended', () => sqlite.prepare('DELETE FROM user_identities WHERE user_id = 7').run()],
    [
      'a sign-in was ended and another linked, so they have as many as before',
      () =>
        sqlite
          .prepare("UPDATE user_identities SET subject = 'subject-swapped' WHERE user_id = 7 AND provider = 'apple'")
          .run(),
    ],
    [
      'their sign-in became the review account',
      () =>
        sqlite.prepare("UPDATE user_identities SET provider = 'review' WHERE user_id = 7 AND provider = 'apple'").run(),
    ],
  ]

  it('the begin of a free month already begun moved', async () => {
    sqlite.prepare("UPDATE users SET free_month_began_at = '2027-01-05T00:00:00.000Z' WHERE id = 7").run()
    const how = scheduled(BEN.id)
    const moved: RunBatch = (statements) => {
      sqlite.prepare("UPDATE users SET free_month_began_at = '2026-12-01T00:00:00.000Z' WHERE id = 7").run()
      return run(statements)
    }
    expect(isGuardFailure(await errorOf(removeUser(env, BEN.id, how, moved)))).toBe(true)
    expect(exists(BEN.id)).toBe(true)
  })

  it.each(CHANGES)('%s', async (_what, change) => {
    const how = scheduled(BEN.id)
    let then: unknown
    const meanwhile: RunBatch = (statements) => {
      change()
      then = everything(sqlite)
      return run(statements)
    }
    const error = await errorOf(removeUser(env, BEN.id, how, meanwhile))
    expect(error instanceof RemovalRefused || isGuardFailure(error)).toBe(true)
    expect(exists(BEN.id)).toBe(true)
    expect(everything(sqlite)).toEqual(then)
  })
})
