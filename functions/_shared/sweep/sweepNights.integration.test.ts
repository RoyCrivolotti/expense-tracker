// @vitest-environment node
/**
 * Apple's silence about a person, counted night after night from the report the night before left: broken by one
 * answer, carried over a night that asked nobody, started again when there is no report to count on from. The switch
 * stays off throughout, so nobody can be removed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppleApiError } from '#functions/_shared/apple/appleStoreApi.ts'
import { reportKey, STUCK_AFTER_NIGHTS, summary, type SweepReport } from '#functions/_shared/sweep/sweepReport.ts'
import { createSweepWorld, DAY, iso, type SweepWorld } from '#functions/_shared/testing/sweepWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'

/** Five past three in the morning UTC on the 30th of January 2030, so the nights cross into February. */
const NOW = Date.UTC(2030, 0, 30, 3, 5)
const SILENT = 'Apple could not answer about their subscription'

let w: SweepWorld
/** The transactions Apple gives no answer about tonight. */
let silent: Set<string>

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level)
      .mockImplementation(() => undefined)
      .mockClear()
  }
  const sqlite = migratedDatabase()
  w = createSweepWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, NOW)
  silent = new Set()
  const asked = w.s.apple.getAllSubscriptionStatuses.bind(w.s.apple)
  vi.spyOn(w.s.apple, 'getAllSubscriptionStatuses').mockImplementation(async (id, options) => {
    if (silent.has(id)) throw new AppleApiError('unavailable', 503)
    return asked(id, options)
  })
})

/** Somebody whose subscription ended long ago, with `days` without access before the first night. */
function lapsed(
  id: string,
  days: number,
): number {
  const person = w.person({ clock: NOW - days * DAY })
  w.row(person, { id, status: 2, expires: NOW - days * DAY, checked: NOW - 2 * DAY })
  w.s.apple.addPurchase(
    { originalTransactionId: id, purchaseDate: NOW - (days + 30) * DAY, expiresDate: NOW - days * DAY },
    2,
  )
  return person
}

/** A database whose statements containing `marker` fail, as D1 would. */
const failingOn =
  (marker: string) =>
  (d1: D1Database): D1Database =>
    ({
      prepare: (sql: string) => {
        if (!sql.includes(marker)) return d1.prepare(sql)
        const fails = () => Promise.reject(new Error('D1_ERROR: injected for the test'))
        const statement = { bind: () => statement, first: fails, all: fails, run: fails, raw: fails }
        return statement
      },
      batch: (statements: D1PreparedStatement[]) => d1.batch(statements),
    }) as unknown as D1Database

const FIRST_STEP = "s.environment = 'Production'"
const LAST_STEP = 'julianday(u.not_entitled_since) <= julianday(?)'

async function night(
  n: number,
  silentTonight: string[],
  fails?: string,
): Promise<SweepReport> {
  w.s.now = new Date(NOW + n * DAY)
  silent = new Set(silentTonight)
  if (fails === undefined) return w.run({ removing: false })
  await expect(w.run({ removing: false, db: failingOn(fails) })).rejects.toThrow('injected')
  return JSON.parse((await w.bucket.memory.get(reportKey(iso(NOW + n * DAY).slice(0, 10)))) ?? '{}') as SweepReport
}

describe('nights in a row without an answer from Apple', () => {
  it('two people, broken by one answer, carried over a failed first and last step, said plainly from the third', async () => {
    const [A, B]: [string, string] = ['2000000000000901', '2000000000000902']
    const a = lapsed(A, 100)
    const b = lapsed(B, 130)
    const review = w.person({ clock: NOW - 300 * DAY, signIn: 'review' })
    // The world's own carried-over ledger, as the owner's is at today's address.
    const roy = w.sqlite.prepare('SELECT id FROM users WHERE legacy_owner IS NOT NULL').get() as { id: number }
    const untouched = () => w.sqlite.prepare('SELECT * FROM users WHERE id IN (?, ?)').all(review, roy.id)
    const before = untouched()

    const nights: SweepReport[] = []
    nights.push(await night(0, [A, B]))
    nights.push(await night(1, [A, B]))
    nights.push(await night(2, [A]))
    nights.push(await night(3, [A, B], FIRST_STEP))
    nights.push(await night(4, [A, B]))
    nights.push(await night(5, [A, B], LAST_STEP))
    nights.push(await night(6, [A, B]))

    const countOf = (
      report: SweepReport,
      person: number,
    ) => w.lineOf(report, person)?.unansweredNights
    expect(nights.map((r) => countOf(r, a))).toEqual([1, 2, 3, undefined, 4, undefined, 5])
    expect(nights.map((r) => countOf(r, b))).toEqual([1, 2, undefined, undefined, 1, undefined, 2])
    expect(nights.map((r) => r.unanswered)).toEqual([
      { [a]: 1, [b]: 1 },
      { [a]: 2, [b]: 2 },
      { [a]: 3 },
      { [a]: 3 },
      { [a]: 4, [b]: 1 },
      { [a]: 4, [b]: 1 },
      { [a]: 5, [b]: 2 },
    ])
    expect(nights[1] && w.lineOf(nights[1], a)?.why).toBe(SILENT)
    expect(nights[2] && w.lineOf(nights[2], a)?.why).toBe(`${SILENT}; no answer from Apple 3 nights in a row`)
    expect(nights[6] && w.lineOf(nights[6], a)?.why).toBe(`${SILENT}; no answer from Apple 5 nights in a row`)
    expect(nights[2] && w.lineOf(nights[2], b)?.outcome).toBe('would-remove')
    expect(nights.map((r) => (summary(r).match(/, (\d+) stuck,/) ?? [])[1])).toEqual([
      '0',
      '0',
      '1',
      '0',
      '1',
      '0',
      '1',
    ])
    expect(vi.mocked(console.warn).mock.calls.map((c) => String(c[0]))).toContain(
      `sweep: person ${a}, 106 days without access, 0 payment(s), 1 subscription(s), 0 tag(s): kept ` +
        `(${SILENT}; no answer from Apple 5 nights in a row)`,
    )

    // The switch was off: nobody was removed, and neither the review account nor the owner's row was read or written.
    for (const person of [a, b, review, roy.id]) expect(w.exists(person)).toBe(true)
    for (const report of nights) {
      expect(report.people.map((p) => p.person).filter((p) => p !== a && p !== b)).toEqual([])
      expect(report.people.some((p) => p.outcome === 'removed')).toBe(false)
    }
    expect(untouched()).toEqual(before)
  })

  it('with no report the night before, or one that cannot be read, the count starts again', async () => {
    const id = '2000000000000917'
    const person = lapsed(id, 95)
    await night(0, [id])
    await night(1, [id])
    await w.bucket.memory.deleteMany!([reportKey(iso(NOW + DAY).slice(0, 10))])
    expect(w.lineOf(await night(2, [id]), person)?.unansweredNights).toBe(1)
    await w.bucket.memory.put(reportKey(iso(NOW + 2 * DAY).slice(0, 10)), '{ not json')
    expect(w.lineOf(await night(3, [id]), person)?.unansweredNights).toBe(1)
    expect(vi.mocked(console.warn).mock.calls.map((c) => String(c[0]))).toContain(
      `sweep: the report of ${iso(NOW + 2 * DAY).slice(0, 10)} could not be read, so Apple's silence is counted from tonight`,
    ) // A reshaped file: counts by position, or keyed in a way this file never writes.
    for (const [n, unanswered] of [
      [
        4,
        Object.assign(
          Array.from({ length: person + 1 }, () => 0),
          { [person]: 9 },
        ),
      ],
      [5, { [`0${person}`]: 9, [`${person}.0`]: 9 }],
    ] as const) {
      await w.bucket.memory.put(reportKey(iso(NOW + (n - 1) * DAY).slice(0, 10)), JSON.stringify({ unanswered }))
      expect(w.lineOf(await night(n, [id]), person)?.unansweredNights, `night ${n}`).toBe(1)
    }
  })

  it('a night run twice counts once, and Apple not set up is counted like Apple not answering', async () => {
    const id = '2000000000000923'
    const person = lapsed(id, 210)
    await night(0, [id])
    expect(w.lineOf(await night(1, [id]), person)?.unansweredNights).toBe(2)
    expect(w.lineOf(await night(1, [id]), person)?.unansweredNights).toBe(2)
    w.s.now = new Date(NOW + 2 * DAY)
    const report = await w.run({ removing: false, apple: null })
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'kept',
      unansweredNights: STUCK_AFTER_NIGHTS,
      why: 'Apple is not set up, so their subscription could not be asked about; no answer from Apple 3 nights in a row',
    })
  })

  it('somebody kept for another reason is never counted, whatever the night before stored', async () => {
    const id = '2000000000000953'
    const person = w.person({ clock: NOW - 91 * DAY })
    w.row(person, { id, status: 3, autoRenew: 1, expires: NOW - 107 * DAY, grace: NOW - 91 * DAY })
    w.s.apple.addPurchase(
      { originalTransactionId: id, purchaseDate: NOW - 137 * DAY, expiresDate: NOW - 107 * DAY },
      3,
      { gracePeriodExpiresDate: NOW - 91 * DAY, isInBillingRetryPeriod: true },
    )
    await w.bucket.memory.put(reportKey(iso(NOW - DAY).slice(0, 10)), JSON.stringify({ unanswered: { [person]: 7 } }))
    for (const n of [0, 1, 2]) {
      const report = await night(n, [])
      expect(w.lineOf(report, person), `night ${n}`).toMatchObject({
        outcome: 'kept',
        why: 'Apple may still charge them',
      })
      expect(w.lineOf(report, person)?.unansweredNights, `night ${n}`).toBeUndefined()
      expect(report.unanswered, `night ${n}`).toEqual({})
    }
    expect(w.exists(person)).toBe(true)
  })

  it('an answer Apple gave but that was not stored tonight is counted, night after night', async () => {
    const id = '2000000000000961'
    const person = lapsed(id, 100)
    // Signed after every night's answer, so none of them is newer and none is stored.
    w.sqlite
      .prepare('UPDATE apple_subscriptions SET apple_signed_at = ? WHERE original_transaction_id = ?')
      .run(iso(NOW + 30 * DAY), id)
    const nights = [await night(0, []), await night(1, []), await night(2, [])]
    expect(nights.map((r) => w.lineOf(r, person)?.unansweredNights)).toEqual([1, 2, 3])
    expect(nights[2] && w.lineOf(nights[2], person)?.why).toBe(
      'Apple’s answer about them was not stored tonight; no answer from Apple 3 nights in a row',
    )
    expect(w.exists(person)).toBe(true)
  })

  it('a night with too many due keeps the count, and an answer the next night ends it', async () => {
    const id = '2000000000000931'
    const person = lapsed(id, 120)
    const others = [91, 92, 93].map((days) => w.person({ clock: NOW - days * DAY }))
    await night(0, [id])
    w.s.now = new Date(NOW + DAY)
    silent = new Set([id])
    const crowded = await w.run({ removing: false, max: 2 })
    expect(crowded.stopped).toMatch(/^4 people are due/)
    expect(w.lineOf(crowded, person)?.unansweredNights).toBeUndefined()
    expect(crowded.unanswered).toEqual({ [person]: 1 })
    expect(w.lineOf(await night(2, [id]), person)?.unansweredNights).toBe(2)
    const answered = await night(3, [])
    expect(w.lineOf(answered, person)).toMatchObject({ outcome: 'would-remove', readFirst: true })
    expect(w.lineOf(answered, person)?.unansweredNights).toBeUndefined()
    expect(answered.unanswered).toEqual({})
    for (const p of [person, ...others]) expect(w.exists(p)).toBe(true)
  })

  it('a night an error stopped their decision neither counts nor ends the count', async () => {
    const id = '2000000000000947'
    const person = lapsed(id, 150)
    await night(0, [id])
    w.s.now = new Date(NOW + DAY)
    silent = new Set()
    const stopped = await w.run({ removing: false, db: failingOn('NOT julianday(checked_at) >= julianday(?)') })
    expect(w.lineOf(stopped, person)).toMatchObject({
      outcome: 'kept',
      error: 'Error: D1_ERROR: injected for the test',
    })
    expect(stopped.unanswered).toEqual({ [person]: 1 })
    expect(w.lineOf(await night(2, [id]), person)?.unansweredNights).toBe(2)
    expect(w.exists(person)).toBe(true)
  })
})
