// @vitest-environment node
// Storing Apple's answer about a subscription with the person's clock, over the real migrations. Every id is made up.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import type { AppleSubscriptionStatus } from '../apple/appleStoreApi'
import { getEntitlement, refreshClock } from './entitlement'
import { instantMs, sqlIsInstant } from './instant'
import { NotThisPersonsSubscription, writeAppleAnswer, type AppleAnswer } from './writeAppleAnswer'

const NOW = new Date('2027-03-01T09:00:00.000Z')
const SUBSCRIPTION = '0000000000000001'
const ms = (iso: string) => Date.parse(iso)

let sqlite: DatabaseSync
let db: D1Database

function addUser(columns: { free_reason?: string; not_entitled_since?: string | undefined } = {}): number {
  const row = sqlite
    .prepare(
      "INSERT INTO users (email, free_reason, not_entitled_since, created_at) VALUES ('p@example.com', ?, ?, '2027-01-01T00:00:00.000Z') RETURNING id",
    )
    .get(columns.free_reason ?? null, columns.not_entitled_since ?? null) as { id: number }
  return row.id
}

interface AnswerFields {
  id?: string
  signed: string
  status?: number
  expires?: string | null
  grace?: string | null
  autoRenew?: 0 | 1
  revoked?: string | null
  intro?: boolean
  environment?: 'Production' | 'Sandbox'
  notice?: AppleAnswer['notice']
}

/** Apple's answer about one subscription, in Apple's own shape and units. */
function answer(f: AnswerFields): AppleAnswer {
  const originalTransactionId = f.id ?? SUBSCRIPTION
  const signedDate = ms(f.signed)
  const expires = f.expires === undefined ? '2027-03-31T23:59:59.999Z' : f.expires
  return {
    originalTransactionId,
    status: (f.status ?? 1) as AppleSubscriptionStatus,
    transaction: {
      transactionId: originalTransactionId,
      originalTransactionId,
      bundleId: 'example.fake.app',
      productId: 'example.fake.monthly',
      purchaseDate: ms('2027-02-01T00:00:00.000Z'),
      expiresDate: expires === null ? null : ms(expires),
      environment: f.environment ?? 'Production',
      inAppOwnershipType: 'PURCHASED',
      appAccountToken: null,
      revocationDate: f.revoked ? ms(f.revoked) : null,
      isUpgraded: false,
      offerType: null,
      signedDate,
    },
    renewal: {
      originalTransactionId,
      autoRenewStatus: f.autoRenew ?? 1,
      autoRenewProductId: 'example.fake.monthly',
      gracePeriodExpiresDate: f.grace ? ms(f.grace) : null,
      isInBillingRetryPeriod: false,
      signedDate,
    },
    inIntroOffer: f.intro ?? false,
    notice: f.notice,
  }
}

const rowOf = (id = SUBSCRIPTION) =>
  sqlite.prepare('SELECT * FROM apple_subscriptions WHERE original_transaction_id = ?').get(id) as
    Record<string, string | number | null> | undefined

const clockOf = (id: number) =>
  (sqlite.prepare('SELECT not_entitled_since FROM users WHERE id = ?').get(id) as { not_entitled_since: string | null })
    .not_entitled_since

/** `db` whose first batch runs only after `racer` has finished, as if `racer` ran between the reads and the write. */
function racing(racer: () => Promise<unknown>): D1Database {
  let raced = false
  return new Proxy(db, {
    get: (
      target,
      key,
    ) =>
      key === 'batch'
        ? async (statements: D1PreparedStatement[]) => {
            if (!raced) {
              raced = true
              await racer()
            }
            return target.batch(statements)
          }
        : (Reflect.get(target, key) as unknown),
  })
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
})

describe('writeAppleAnswer', () => {
  it('stores a new subscription for the person, every date in the one format, and clears their clock', async () => {
    const id = addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' })
    const written = await writeAppleAnswer(
      db,
      id,
      answer({
        signed: '2027-02-28T23:59:59.999Z',
        grace: '2027-04-15T00:00:00.000Z',
        intro: true,
        notice: { type: 'SUBSCRIBED', subtype: 'INITIAL_BUY', signedDate: ms('2027-02-28T23:59:59.000Z') },
      }),
      NOW,
    )

    expect(written).toEqual({ stored: true, entitlement: await getEntitlement(db, id, NOW) })
    expect(written.entitlement).toMatchObject({ state: 'trial', entitled: true, removeAfter: null })
    expect(rowOf()).toEqual({
      original_transaction_id: SUBSCRIPTION,
      user_id: id,
      environment: 'Production',
      product_id: 'example.fake.monthly',
      status: 1,
      expires_at: '2027-03-31T23:59:59.999Z',
      grace_expires_at: '2027-04-15T00:00:00.000Z',
      auto_renew: 1,
      in_intro_offer: 1,
      revoked_at: null,
      apple_signed_at: '2027-02-28T23:59:59.999Z',
      checked_at: NOW.toISOString(),
      last_notice_type: 'SUBSCRIBED',
      last_notice_subtype: 'INITIAL_BUY',
      last_notice_at: '2027-02-28T23:59:59.000Z',
      bound_at: NOW.toISOString(),
    })
    expect(clockOf(id)).toBeNull()
  })

  it.each([
    ['a year end', '2027-12-31T23:59:59.999Z', '2028-01-01T00:00:00.000Z'],
    ['a leap day', '2028-02-29T23:59:59.999Z', '2028-03-01T00:00:00.000Z'],
    ['a month end', '2027-04-30T23:59:59.000Z', '2027-05-01T00:00:00.000Z'],
  ])('keeps the newer of two answers signed either side of %s, in either order', async (_, older, newer) => {
    const now = new Date('2028-03-02T00:00:00.000Z')
    const paid = answer({ signed: older, status: 1, expires: '2028-04-01T00:00:00.000Z' })
    const refunded = answer({ signed: newer, status: 5, revoked: '2028-03-01T00:00:00.000Z' })

    const id = addUser()
    expect((await writeAppleAnswer(db, id, paid, now)).stored).toBe(true)
    expect((await writeAppleAnswer(db, id, refunded, now)).stored).toBe(true)
    expect(rowOf()).toMatchObject({ status: 5, apple_signed_at: newer })

    sqlite.exec('DELETE FROM apple_subscriptions')
    expect((await writeAppleAnswer(db, id, refunded, now)).stored).toBe(true)
    const late = await writeAppleAnswer(db, id, paid, now)
    expect(late).toMatchObject({ stored: false, entitlement: { state: 'refunded', entitled: false } })
    expect(rowOf()).toMatchObject({ status: 5, apple_signed_at: newer })
  })

  it('does not store an answer signed at the same instant as the one it holds', async () => {
    const id = addUser()
    await writeAppleAnswer(db, id, answer({ signed: '2027-02-28T00:00:00.000Z', status: 1 }), NOW)
    const again = await writeAppleAnswer(db, id, answer({ signed: '2027-02-28T00:00:00.000Z', status: 2 }), NOW)

    expect(again.stored).toBe(false)
    expect(rowOf()).toMatchObject({ status: 1 })
  })

  it('replaces a held answer whose signing date is not in the format, rather than keeping it for ever', async () => {
    const id = addUser()
    await writeAppleAnswer(db, id, answer({ signed: '2027-02-28T00:00:00.000Z', status: 2 }), NOW)
    sqlite.exec("UPDATE apple_subscriptions SET apple_signed_at = 'soon'")

    expect((await writeAppleAnswer(db, id, answer({ signed: '2027-02-28T00:00:01.000Z' }), NOW)).stored).toBe(true)
    expect(rowOf()).toMatchObject({ status: 1, apple_signed_at: '2027-02-28T00:00:01.000Z' })
  })

  it('reads the format in SQL exactly as in code, so the held answer is judged the same way in both', () => {
    for (const text of [
      '2027-12-31T23:59:59.999Z',
      '2028-01-01T00:00:00.000Z',
      '2028-02-29T23:59:59.999Z',
      '2028-03-01T00:00:00.000Z',
      '2027-02-29T00:00:00.000Z',
      '2027-02-30T00:00:00.000Z',
      '2027-03-01T24:00:00.000Z',
      '2027-03-01T23:59:60.000Z',
      '2027-03-01 09:00:00',
      '2027-03-01T09:00:00Z',
      '2027-03-01T09:00:00.000+00:00',
      'soon',
      '',
    ]) {
      const { same } = sqlite.prepare(`SELECT ${sqlIsInstant('?1')} AS same`).get(text) as { same: number }
      expect(same === 1, text).toBe(!Number.isNaN(instantMs(text)))
    }
  })

  it('starts the clock when access ends and clears it when access comes back, in the same write', async () => {
    const id = addUser()
    await writeAppleAnswer(db, id, answer({ signed: '2027-02-01T00:00:00.000Z' }), NOW)
    expect(clockOf(id)).toBeNull()

    const refund = await writeAppleAnswer(
      db,
      id,
      answer({ signed: '2027-02-27T00:00:00.000Z', status: 5, revoked: '2027-02-26T12:00:00.000Z' }),
      NOW,
    )
    expect(clockOf(id)).toBe('2027-02-26T12:00:00.000Z')
    expect(refund.entitlement).toEqual(await getEntitlement(db, id, NOW))
    expect(refund.entitlement.removeAfter).toBe('2027-05-27T12:00:00.000Z')

    await writeAppleAnswer(db, id, answer({ id: '0000000000000002', signed: '2027-02-28T00:00:00.000Z' }), NOW)
    expect(clockOf(id)).toBeNull()
  })

  it('keeps the latest notice when an answer comes without one, and when it is bound', async () => {
    const id = addUser()
    const notice = { type: 'DID_RENEW', subtype: null, signedDate: ms('2027-02-01T00:00:00.000Z') }
    await writeAppleAnswer(db, id, answer({ signed: '2027-02-01T00:00:00.000Z', notice }), new Date('2027-02-01'))
    await writeAppleAnswer(db, id, answer({ signed: '2027-02-02T00:00:00.000Z' }), NOW)

    expect(rowOf()).toMatchObject({
      last_notice_type: 'DID_RENEW',
      last_notice_subtype: null,
      last_notice_at: '2027-02-01T00:00:00.000Z',
      checked_at: NOW.toISOString(),
      bound_at: '2027-02-01T00:00:00.000Z',
    })
  })

  it('never moves a subscription that is another person’s or nobody’s, and writes nothing', async () => {
    const owner = addUser()
    const other = addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' })
    await writeAppleAnswer(db, owner, answer({ signed: '2027-02-01T00:00:00.000Z' }), NOW)
    const before = rowOf()

    await expect(writeAppleAnswer(db, other, answer({ signed: '2027-02-02T00:00:00.000Z' }), NOW)).rejects.toThrow(
      NotThisPersonsSubscription,
    )
    expect(rowOf()).toEqual(before)
    expect(clockOf(other)).toBe('2027-01-01T00:00:00.000Z')

    sqlite.exec('UPDATE apple_subscriptions SET user_id = NULL')
    await expect(writeAppleAnswer(db, owner, answer({ signed: '2027-02-02T00:00:00.000Z' }), NOW)).rejects.toThrow(
      NotThisPersonsSubscription,
    )
    expect(rowOf()).toMatchObject({ user_id: null, apple_signed_at: '2027-02-01T00:00:00.000Z' })
  })

  it.each([
    ['the first', 0],
    ['the second', 1],
  ])('refuses %s of two people whose reads cross, once its clock is put right', async (_, loser) => {
    const people = [addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' }), addUser()]
    const [late, early] = loser === 0 ? people : [people[1]!, people[0]!]
    // The loser's answer is the newer, so only the check of whose row it is stops it.
    const first = answer({ signed: '2027-02-01T00:00:00.000Z' })
    const newer = answer({ signed: '2027-02-02T00:00:00.000Z', autoRenew: 0 })

    const writing = writeAppleAnswer(
      racing(() => writeAppleAnswer(db, early!, first, NOW)),
      late!,
      newer,
      NOW,
    )
    await expect(writing).rejects.toThrow(NotThisPersonsSubscription)
    expect(rowOf()).toMatchObject({ user_id: early, auto_renew: 1, apple_signed_at: '2027-02-01T00:00:00.000Z' })
    expect(await getEntitlement(db, early!, NOW)).toMatchObject({ state: 'paying' })
    expect(await getEntitlement(db, late!, NOW)).toMatchObject({ state: 'lapsed', entitled: false })
    expect(clockOf(late!)).not.toBeNull()
  })

  it('answers not stored, without refusing, when the person’s own newer answer lands between its read and its write', async () => {
    const id = addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' })
    const older = answer({ signed: '2027-02-01T00:00:00.000Z', status: 2, expires: '2027-02-01T00:00:00.000Z' })
    const newer = answer({ signed: '2027-02-02T00:00:00.000Z' })

    const written = await writeAppleAnswer(
      racing(() => writeAppleAnswer(db, id, newer, NOW)),
      id,
      older,
      NOW,
    )
    expect(written).toEqual({ stored: false, entitlement: await getEntitlement(db, id, NOW) })
    expect(written.entitlement).toMatchObject({ state: 'paying', entitled: true })
    expect(rowOf()).toMatchObject({ user_id: id, apple_signed_at: '2027-02-02T00:00:00.000Z' })
    expect(clockOf(id)).toBeNull()
  })

  it('stores nothing for a person removed between its read and its write', async () => {
    const id = addUser()
    const gone = () => Promise.resolve(sqlite.prepare('DELETE FROM users WHERE id = ?').run(id))
    await expect(
      writeAppleAnswer(racing(gone), id, answer({ signed: '2027-02-01T00:00:00.000Z' }), NOW),
    ).rejects.toThrow(/has no row/)
    expect(rowOf()).toBeUndefined()
  })

  it('writes the subscription and the clock in one batch: both or neither', async () => {
    const id = addUser({ not_entitled_since: '2027-01-01T00:00:00.000Z' })
    const batch = vi.spyOn(db, 'batch')
    await writeAppleAnswer(db, id, answer({ signed: '2027-02-01T00:00:00.000Z' }), NOW)
    expect(batch).toHaveBeenCalledTimes(1)
    expect(batch.mock.calls[0]?.[0]).toHaveLength(2)

    sqlite.exec(
      "CREATE TRIGGER refuse_clock BEFORE UPDATE OF not_entitled_since ON users BEGIN SELECT RAISE(ABORT, 'refused'); END",
    )
    const status5 = answer({ id: '0000000000000002', signed: '2027-02-01T00:00:00.000Z', status: 5 })
    const lapsedUser = addUser()
    await expect(writeAppleAnswer(db, lapsedUser, status5, NOW)).rejects.toThrow(/refused/)
    expect(rowOf('0000000000000002')).toBeUndefined()
  })

  it('refuses an answer it cannot store faithfully before writing anything', async () => {
    const id = addUser()
    const mixed = answer({ signed: '2027-02-01T00:00:00.000Z' })
    mixed.renewal.originalTransactionId = '0000000000000009'
    await expect(writeAppleAnswer(db, id, mixed, NOW)).rejects.toThrow(/different subscriptions/)

    const undated = answer({ signed: '2027-02-01T00:00:00.000Z' })
    undated.transaction.expiresDate = Number.NaN
    await expect(writeAppleAnswer(db, id, undated, NOW)).rejects.toThrow(RangeError)
    expect(rowOf()).toBeUndefined()
  })

  it('throws on every read that fails, writing nothing', async () => {
    await expect(writeAppleAnswer(db, 999_999, answer({ signed: '2027-02-01T00:00:00.000Z' }), NOW)).rejects.toThrow(
      /no row/,
    )
    expect(rowOf()).toBeUndefined()

    const id = addUser()
    sqlite.exec('DROP TABLE apple_subscriptions')
    await expect(writeAppleAnswer(db, id, answer({ signed: '2027-02-01T00:00:00.000Z' }), NOW)).rejects.toThrow(
      /no such table/,
    )
    expect(clockOf(id)).toBeNull()
  })

  it('is written as an upsert that names its conflict, never REPLACE', () => {
    for (const file of ['subscriptionRepository.ts', 'writeAppleAnswer.ts']) {
      const text = readFileSync(join(import.meta.dirname, file), 'utf8')
      expect(text, file).not.toMatch(/\bREPLACE\b/i)
    }
  })
})

describe('writeAppleAnswer and refreshClock', () => {
  const free = { free_reason: 'gift' }
  const states: [string, AnswerFields, { free_reason?: string }?][] = [
    ['trial', { signed: '2027-02-01T00:00:00.000Z', intro: true }],
    ['paying', { signed: '2027-02-01T00:00:00.000Z' }],
    ['renewing', { signed: '2027-02-01T00:00:00.000Z', expires: '2027-02-28T09:00:00.001Z' }],
    ['grace', { signed: '2027-02-01T00:00:00.000Z', status: 4, grace: '2027-03-01T09:00:00.001Z' }],
    ['billing_retry', { signed: '2027-02-01T00:00:00.000Z', status: 4, grace: '2027-03-01T09:00:00.000Z' }],
    ['billing_retry', { signed: '2027-02-01T00:00:00.000Z', status: 3, expires: '2027-02-28T23:59:59.999Z' }],
    ['lapsed', { signed: '2027-02-01T00:00:00.000Z', status: 2, expires: '2027-02-28T23:59:59.999Z' }],
    ['lapsed', { signed: '2027-02-01T00:00:00.000Z', expires: null }],
    ['refunded', { signed: '2027-02-01T00:00:00.000Z', status: 5, revoked: '2027-02-14T00:00:00.000Z' }],
    ['free', { signed: '2027-02-01T00:00:00.000Z', status: 2 }, free],
  ]

  it.each(states)(
    'give the same clock for %s, from no clock and from one already running',
    async (state, fields, user) => {
      for (const since of [undefined, '2027-01-01T00:00:00.000Z']) {
        sqlite = migratedDatabase()
        db = sqliteD1(sqlite)
        const byAnswer = addUser({ ...user, not_entitled_since: since })
        const byRefresh = addUser({ ...user, not_entitled_since: since })

        const written = await writeAppleAnswer(db, byAnswer, answer({ ...fields, id: '0000000000000001' }), NOW)
        await writeAppleAnswer(db, byRefresh, answer({ ...fields, id: '0000000000000002' }), NOW)
        sqlite.prepare('UPDATE users SET not_entitled_since = ? WHERE id = ?').run(since ?? null, byRefresh)
        const refreshed = await refreshClock(db, byRefresh, NOW)

        expect(written.entitlement.state, `${state} from ${since}`).toBe(state)
        expect(clockOf(byAnswer), `${state} from ${since}`).toBe(clockOf(byRefresh))
        expect(written.entitlement).toEqual(refreshed)
      }
    },
  )
})
