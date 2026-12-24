// @vitest-environment node
/**
 * The daily sweep's rules, one breaking case each: the switch, who is never looked at, Apple asked again, the limits of
 * a run, the clock, and the 90 days as Keel's free month counts them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppleErrorKind } from '#functions/_shared/apple/appleStoreApi.ts'
import { keysOlderThan } from '#functions/_shared/backupPrune.ts'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { freeMonthOf, monthAfterLinking } from '#functions/_shared/entitlement/freeMonth.ts'
import {
  DEFAULT_MAX_REMOVALS,
  MAX_CLOCK_WRITES,
  MAX_COUNTED_WAITING,
  sweepEntitlements,
  sweepSettings,
} from '#functions/_shared/sweep/entitlementSweep.ts'
import { reportKey, type SweepReport } from '#functions/_shared/sweep/sweepReport.ts'
import { STORE_SETTINGS } from '#functions/_shared/testing/storeWorld.ts'
import { createSweepWorld, DAY, iso, type SweepWorld } from '#functions/_shared/testing/sweepWorld.ts'
import { invokeAsSession } from '#functions/_shared/testing/invokeAsSession.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postReview } from '#functions/api/auth/review.ts'

/** Midnight UTC at the start of the 1st of March of a leap year: the day before is the 29th of February. */
const NOW = Date.UTC(2028, 2, 1)
const ID = '2000000000000011'

let w: SweepWorld

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  const sqlite = migratedDatabase()
  w = createSweepWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, NOW)
})

// A review sign-in fakes the clock; one that throws must not leave it faked for the tests after.
afterEach(() => {
  vi.useRealTimers()
})

const users = () => w.sqlite.prepare('SELECT * FROM users ORDER BY id').all()

describe('the switch', () => {
  it('unset, it removes nobody and lists each person it would remove', async () => {
    const people = [91, 120, 500].map((days) => w.person({ clock: NOW - days * DAY }))
    const report = await w.run({ removing: false })
    for (const person of people) {
      expect(w.exists(person)).toBe(true)
      expect(w.lineOf(report, person)).toMatchObject({ outcome: 'would-remove', why: 'REMOVE_UNENTITLED is not set' })
    }
    expect(report.removing).toBe(false)
  })

  it('anything but 1 is unset', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    for (const value of ['true', 'yes', ' 0', '11']) {
      w.s.env = { ...w.s.env, REMOVE_UNENTITLED: value }
      const report = await w.run({ removing: false, env: { ...w.s.env, REMOVE_UNENTITLED: value } })
      expect(w.lineOf(report, person)?.outcome, value).toBe('would-remove')
    }
    expect(w.exists(person)).toBe(true)
  })
})

describe('who is never looked at', () => {
  function neverLookedAt() {
    const old = NOW - 400 * DAY
    const carried = w.sqlite
      .prepare(
        `INSERT INTO users (legacy_owner, email, free_reason, not_entitled_since, welcomed_at, created_at)
         VALUES ('carried-one@example.com', 'carried-one@example.com', 'owner', ?, ?, ?) RETURNING id`,
      )
      .get(iso(old), iso(old), iso(old)) as { id: number }
    const carriedNotFree = w.sqlite
      .prepare(
        `INSERT INTO users (legacy_owner, email, not_entitled_since, welcomed_at, created_at)
         VALUES ('carried-two@example.com', 'carried-two@example.com', ?, ?, ?) RETURNING id`,
      )
      .get(iso(old), iso(old), iso(old)) as { id: number }
    const free = w.person({ clock: old, free: 'friend' })
    const review = w.person({ clock: old, signIn: 'review' })
    return [carried.id, carriedNotFree.id, free, review]
  }

  it('a carried-over ledger, a free person and the review account are left out of the query and never written', async () => {
    const people = neverLookedAt()
    const before = users()
    const report = await w.run()
    expect(report.people).toEqual([])
    expect(users()).toEqual(before)
    for (const person of people) expect(w.exists(person)).toBe(true)
  })

  it('with the query’s exclusion gone, the free ones have access and the others are refused by removeUser', async () => {
    const [carried, carriedNotFree, free, review] = neverLookedAt()
    const report = await w.run({ swept: '1' })
    const why = (person: number) => w.lineOf(report, person)?.why
    // A free mark is access, so the decision does not list them; removeUser's own refusal is tested beside it.
    expect([why(carried!), why(carriedNotFree!), why(free!), why(review!)]).toEqual([
      undefined,
      'refused: carried-over',
      undefined,
      'refused: review',
    ])
    for (const person of [carried, carriedNotFree, free, review]) expect(w.exists(person!)).toBe(true)
  })

  it('the review account as its sign-in makes it, with its clock running for 200 days, is never listed', async () => {
    // Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
    const code = ['review', 'code', 'for', 'the', 'sweep', 'tests'].join('-')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW - 200 * DAY)
    const answer = await invokeAsSession(
      postReview,
      { ...w.s.env, REVIEW_SIGN_IN_CODE: code, SIGN_IN_RATE_KEY: 'rate-key-for-the-sweep-tests' },
      {
        path: '/api/auth/review',
        method: 'POST',
        body: { code },
        headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.9' },
      },
    )
    vi.useRealTimers()
    expect(answer.status).toBe(200)
    const reviewer = w.sqlite.prepare("SELECT user_id AS id FROM user_identities WHERE provider = 'review'").get() as {
      id: number
    }
    // Started, not entitled and not free: without its exclusion it would be due.
    expect(w.sqlite.prepare('SELECT free_reason, not_entitled_since FROM users WHERE id = ?').get(reviewer.id)).toEqual(
      {
        free_reason: null,
        not_entitled_since: iso(NOW - 200 * DAY),
      },
    )
    const other = w.person({ clock: NOW - 91 * DAY })
    for (const removing of [false, true]) {
      const report = await w.run({ removing })
      expect(w.lineOf(report, reviewer.id), String(removing)).toBeUndefined()
      expect(w.lineOf(report, other)?.outcome).toBe(removing ? 'removed' : 'would-remove')
    }
    const refused = await w.run({ swept: '1' })
    expect(w.lineOf(refused, reviewer.id)).toMatchObject({ outcome: 'kept', why: 'refused: review' })
    expect(w.exists(reviewer.id)).toBe(true)
  })
})

describe('the review account’s clock', () => {
  // Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
  const code = ['the', 'reviewer', 'clock', 'test', 'code', 'only'].join('-')

  async function reviewSignIn(at: number): Promise<void> {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at)
    const answer = await invokeAsSession(
      postReview,
      { ...w.s.env, REVIEW_SIGN_IN_CODE: code, SIGN_IN_RATE_KEY: 'rate-key-for-the-clock-test' },
      {
        path: '/api/auth/review',
        method: 'POST',
        body: { code },
        headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '198.51.100.23' },
      },
    )
    vi.useRealTimers()
    expect(answer.status).toBe(200)
  }

  it('is the moment of its first sign-in, and no later sign-in or night of the sweep moves or empties it', async () => {
    const first = NOW - 37 * DAY - 5 * 3_600_000
    await reviewSignIn(first)
    const reviewer = (
      w.sqlite.prepare("SELECT user_id AS id FROM user_identities WHERE provider = 'review'").get() as { id: number }
    ).id
    const clock = () => w.clockOf(reviewer)
    expect(clock()).toBe(iso(first))
    // Nights on which the clock step sets one person's clock and clears another's.
    const unset = w.person({ clock: null })
    const paying = w.person({ clock: NOW - 10 * DAY })
    w.row(paying, { id: '2000000000000977', status: 1, autoRenew: 1, expires: NOW + 20 * DAY, checked: NOW })
    for (const [night, removing] of [
      [0, false],
      [1, true],
      [64, true],
    ] as const) {
      w.s.now = new Date(NOW + night * DAY)
      if (night === 1) await reviewSignIn(NOW + DAY + 3_600_000)
      const report = await w.run({ removing })
      expect(w.lineOf(report, reviewer), `night ${night}`).toBeUndefined()
      expect(clock(), `night ${night}`).toBe(iso(first))
      if (night === 0) expect([w.clockOf(unset), w.clockOf(paying)]).toEqual([iso(NOW), null])
    }
    expect(w.exists(reviewer)).toBe(true)
  })
})

describe('Apple, asked again before each removal', () => {
  const KINDS: AppleErrorKind[] = ['not_found', 'unauthorized', 'rate_limited', 'unavailable', 'timeout', 'rejected']

  function lapsedSubscriber() {
    const person = w.person({ clock: NOW - 91 * DAY })
    w.row(person, { id: ID, status: 2, expires: NOW - 91 * DAY, checked: NOW - DAY })
    w.s.apple.addPurchase({ originalTransactionId: ID, purchaseDate: NOW - 121 * DAY, expiresDate: NOW - 91 * DAY }, 2)
    return person
  }

  it.each(KINDS)('Apple failing with %s keeps them, reported as Apple not answering', async (kind) => {
    const person = lapsedSubscriber()
    w.s.apple.failNext('getAllSubscriptionStatuses', kind)
    const report = await w.run()
    expect(w.exists(person)).toBe(true)
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'kept',
      why: 'Apple could not answer about their subscription',
    })
  })

  it('Apple answering that it ended: removed, and Apple was asked in production only', async () => {
    const person = lapsedSubscriber()
    const report = await w.run()
    expect(w.lineOf(report, person)?.outcome).toBe('removed')
    expect(w.exists(person)).toBe(false)
    expect(w.s.apple.calls.map((c) => c.environment)).toEqual(['Production'])
  })

  it('subscribed again on day 91: Apple says so, the answer is stored and the clock cleared, nobody removed', async () => {
    const person = lapsedSubscriber()
    const bought = w.s.apple.purchases.get(ID)!
    bought.status = 1
    bought.transaction = { ...bought.transaction, purchaseDate: NOW - DAY / 2, expiresDate: NOW + 30 * DAY }
    const report = await w.run()
    expect(w.exists(person)).toBe(true)
    expect(w.clockOf(person)).toBeNull()
    expect(w.lineOf(report, person)).toMatchObject({ outcome: 'corrected' })
  })

  it('a Sandbox row is never asked about and is taken as stored', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    w.row(person, { id: ID, environment: 'Sandbox', status: 1, autoRenew: 1, expires: NOW - 92 * DAY })
    const report = await w.run()
    expect(w.s.apple.calls).toEqual([])
    expect(w.lineOf(report, person)?.outcome).toBe('removed')
  })

  it('a sandbox answer about a Production row is refused, even with the sandbox on for the store', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    w.row(person, { id: ID, status: 2, expires: NOW - 91 * DAY, checked: NOW - 3 * DAY })
    w.s.apple.addPurchase({ originalTransactionId: ID, purchaseDate: NOW - 5 * DAY, expiresDate: NOW + 25 * DAY })
    const asked = w.s.apple.getAllSubscriptionStatuses.bind(w.s.apple)
    vi.spyOn(w.s.apple, 'getAllSubscriptionStatuses').mockImplementation(async (id, options) => {
      const answer = await asked(id, options)
      const sandbox = (t: (typeof answer.groups)[number]['lastTransactions'][number]) => ({
        ...t,
        transaction: { ...t.transaction, environment: 'Sandbox' as const },
      })
      return {
        ...answer,
        groups: answer.groups.map((g) => ({ ...g, lastTransactions: g.lastTransactions.map(sandbox) })),
      }
    })
    w.s.env = { ...w.s.env, APPLE_ACCEPT_SANDBOX: '1' }
    expect(sweepSettings(w.s.env)?.acceptSandbox).toBe(false)
    const report = await w.run()
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'kept',
      why: 'Apple’s answer did not hold their subscription',
    })
    expect(w.s.rows()[0]).toMatchObject({ environment: 'Production', status: 2 })
    expect(w.clockOf(person)).toBe(iso(NOW - 91 * DAY))
  })

  it('the Worker builds the real client: a copied APPLE_API=fake gives no Apple, and nobody with a row goes', async () => {
    const person = lapsedSubscriber()
    const env = { ...w.s.env, ...STORE_SETTINGS, APPLE_API: 'fake', REMOVE_UNENTITLED: '1', BACKUPS: w.bucket.binding }
    expect(await sweepEntitlements(env, true, () => w.s.now)).toMatch(/^sweep: removal on, 1 due, 0 removed/)
    expect(w.exists(person)).toBe(true)
    expect(w.s.apple.calls).toEqual([])
    const report = JSON.parse((await w.bucket.memory.get(reportKey('2028-03-01'))) ?? '{}') as SweepReport
    expect(report.people[0]?.why).toMatch(/Apple is not set up/)
  })

  it('readAt comes after its own question to Apple, so its own answer does not stop it', async () => {
    const person = lapsedSubscriber()
    let tick = NOW
    const report = await w.run({ clock: () => new Date((tick += 7)) })
    expect(w.lineOf(report, person)?.outcome).toBe('removed')
  })

  it('an answer of Apple’s written for them between the read and the batch undoes the batch', async () => {
    const person = lapsedSubscriber()
    const db = w.s.env.DB
    const batch = db.batch.bind(db)
    db.batch = async (statements) => {
      if (statements.length > 3) w.sqlite.prepare('UPDATE apple_subscriptions SET checked_at = ?').run(iso(NOW + 1))
      return batch(statements)
    }
    const report = await w.run()
    expect(w.exists(person)).toBe(true)
    expect(w.lineOf(report, person)?.why).toBe('changed while deciding')
  })
})

describe('the limits of one run', () => {
  it('more due than SWEEP_MAX_REMOVALS: nobody is removed or asked about', async () => {
    const people = [91, 92, 93].map((days) => w.person({ clock: NOW - days * DAY }))
    const report = await w.run({ max: 2 })
    expect(report.stopped).toMatch(/3 people are due, more than 2/)
    for (const person of people) {
      expect(w.exists(person)).toBe(true)
      expect(w.lineOf(report, person)?.outcome).toBe('waiting')
    }
    expect((await w.run({ max: 3 })).people.map((p) => p.outcome)).toEqual(['removed', 'removed', 'removed'])
  })

  it(`unset, the limit is ${DEFAULT_MAX_REMOVALS}: one more than that removes nobody`, async () => {
    const people = Array.from({ length: DEFAULT_MAX_REMOVALS + 1 }, (_, i) => w.person({ clock: NOW - (91 + i) * DAY }))
    const report = await w.run()
    expect(report.maxRemovals).toBe(20)
    expect(report.stopped).toBe('21 people are due, more than 20: nobody was removed or asked about')
    expect(people.every((p) => w.exists(p))).toBe(true)
    w.sqlite.prepare('UPDATE users SET not_entitled_since = ? WHERE id = ?').run(iso(NOW - 10 * DAY), people[0] ?? 0)
    expect((await w.run()).people.filter((p) => p.outcome === 'removed')).toHaveLength(20)
  })

  it.each(['', '  '])('set to %j, the limit is the default', async (max) => {
    w.person({ clock: NOW - 91 * DAY })
    const report = await w.run({ max })
    expect(report.maxRemovals).toBe(DEFAULT_MAX_REMOVALS)
    expect(report.people.map((p) => p.outcome)).toEqual(['removed'])
  })

  it.each([true, false])('set to 0, nobody is removed or asked about (removal on: %s)', async (removing) => {
    const people = [91, 300].map((days) => w.person({ clock: NOW - days * DAY }))
    const report = await w.run({ removing, max: '0' })
    expect(report.maxRemovals).toBe(0)
    expect(report.stopped).toBe('2 people are due, more than 0: nobody was removed or asked about')
    expect(report.people.map((p) => [p.person, p.outcome])).toEqual(people.map((p) => [p, 'waiting']))
    expect(people.every((p) => w.exists(p))).toBe(true)
  })

  it.each(['-1', '-0', 'abc', '2.5', '1e3', '20 people', String(2 ** 53)])(
    'set to %j: the removals step fails, after the clocks, and nobody is removed',
    async (max) => {
      const due = w.person({ clock: NOW - 91 * DAY })
      const unset = w.person({ clock: null })
      const run = w.run({ max })
      await expect(run).rejects.toThrow(
        `SWEEP_MAX_REMOVALS is ${JSON.stringify(max)}, not a whole number of zero or more`,
      )
      const report = JSON.parse((await w.bucket.memory.get(reportKey('2028-03-01'))) ?? '{}') as SweepReport
      expect(report.maxRemovals).toBeNull()
      expect(report.failed).toMatch(/^the removals failed \(Error: SWEEP_MAX_REMOVALS is /)
      expect(report.people).toEqual([])
      expect(report.clocks.set).toBe(1)
      expect([w.exists(due), w.clockOf(unset)]).toEqual([true, iso(NOW)])
    },
  )

  it('a night whose backup is not whole removes nobody', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    const report = await w.run({ backupWhole: false })
    expect(report.stopped).toMatch(/backup is not whole/)
    expect(w.lineOf(report, person)?.outcome).toBe('waiting')
    expect(w.exists(person)).toBe(true)
  })

  it('an Apple sign-in that cannot be ended at Apple keeps them', async () => {
    const person = w.person({ clock: NOW - 91 * DAY, signIn: 'apple' })
    const report = await w.run()
    expect(w.exists(person)).toBe(true)
    expect(w.lineOf(report, person)?.why).toMatch(/Apple’s sign-in settings are missing/)
  })
})

describe('the clock', () => {
  it('a person with access whose clock was left set is corrected, not removed', async () => {
    const person = w.person({ clock: NOW - 300 * DAY })
    w.row(person, { id: ID, status: 1, autoRenew: 1, expires: NOW + 20 * DAY, checked: NOW - DAY })
    const report = await w.run()
    expect(w.clockOf(person)).toBeNull()
    expect(report.clocks.cleared).toBe(1)
    expect(report.people).toEqual([])
    expect(w.exists(person)).toBe(true)
  })

  it('an empty clock without access is set from tonight, not from sign-up, so the 90 days are all still to come', async () => {
    const person = w.person({ clock: null, created: NOW - 500 * DAY })
    const report = await w.run()
    expect(w.clockOf(person)).toBe(iso(NOW))
    expect(report.clocks.set).toBe(1)
    expect(w.exists(person)).toBe(true)
  })

  it.each([
    [91, 'removed'],
    [90, 'removed'],
    [89, undefined],
  ])('never started, clock from sign-up %i days ago: %s', async (days, outcome) => {
    const person = w.person({ clock: NOW - days * DAY, started: false })
    const report = await w.run()
    expect(w.lineOf(report, person)?.outcome).toBe(outcome)
  })

  it('one millisecond short of 90 days is not due, across the 29th of February', async () => {
    const person = w.person({ clock: NOW - 90 * DAY + 1 })
    expect((await w.run()).people).toEqual([])
    expect(w.exists(person)).toBe(true)
  })

  it('a refund 91 days ago that Apple still tells: removed; one in grace: not looked at', async () => {
    const refunded = w.person({ clock: NOW - 91 * DAY })
    w.row(refunded, { id: ID, status: 5, revoked: NOW - 91 * DAY, expires: NOW - 80 * DAY })
    w.s.apple.addPurchase(
      {
        originalTransactionId: ID,
        revocationDate: NOW - 91 * DAY,
        expiresDate: NOW - 80 * DAY,
        purchaseDate: NOW - 110 * DAY,
      },
      5,
    )
    const inGrace = w.person({ clock: NOW - 300 * DAY })
    w.row(inGrace, { id: '2000000000000012', status: 4, autoRenew: 1, expires: NOW - 5 * DAY, grace: NOW + DAY })
    const report = await w.run()
    expect(w.exists(refunded)).toBe(false)
    expect(w.exists(inGrace)).toBe(true)
    expect(w.lineOf(report, inGrace)).toBeUndefined()
  })
})

describe('Keel’s free month', () => {
  it('a month that ended 100 days ago with no subscription: removed, and a note kept for each sign-in', async () => {
    const person = w.person({ clock: NOW - 131 * DAY, monthBegan: NOW - 131 * DAY })
    const report = await w.run()
    expect(w.lineOf(report, person)?.outcome).toBe('removed')
    expect(w.sqlite.prepare('SELECT COUNT(*) AS n FROM free_month_notes').get()).toEqual({ n: 1 })
  })

  it('a month that ended 80 days ago is not due, though the clock from sign-up is 110 days old', async () => {
    const person = w.person({ clock: NOW - 110 * DAY, monthBegan: NOW - 110 * DAY })
    expect((await w.run()).people).toEqual([])
    expect(w.exists(person)).toBe(true)
  })

  it('a month that ended less than a day short of 90 days ago is not due, though the clock is 120 days old', async () => {
    // A calendar month: the begin is moved until its end falls six hours inside the 90 days.
    const target = NOW - 90 * DAY + 6 * 3_600_000
    const firstEnd = Date.parse((freeMonthOf(iso(NOW - 120 * DAY), new Date(NOW)) as { ends: string }).ends)
    const person = w.person({ clock: NOW - 120 * DAY, monthBegan: NOW - 120 * DAY + (target - firstEnd) })
    const { removeAfter } = await getEntitlement(w.s.env.DB, person, new Date(NOW))
    expect(Date.parse(removeAfter ?? '') - NOW).toBe(6 * 3_600_000)
    expect((await w.run()).people).toEqual([])
    expect(w.exists(person)).toBe(true)
  })

  it('back after a year with the month long over: 90 days from Start, never from the old month', async () => {
    const person = w.person({ clock: NOW - 10 * DAY, monthBegan: NOW - 400 * DAY, created: NOW - 10 * DAY })
    expect((await w.run()).people).toEqual([])
    expect(w.exists(person)).toBe(true)
  })

  it('linking ended a running month: 90 days from the linking day', async () => {
    const linkedAt = new Date(NOW - 89 * DAY)
    const after = monthAfterLinking(iso(NOW - 95 * DAY), iso(NOW - 300 * DAY), linkedAt)
    const person = w.person({ clock: null, monthBegan: NOW - 300 * DAY })
    w.sqlite.prepare('UPDATE users SET not_entitled_since = ? WHERE id = ?').run(after.notEntitledSince, person)
    expect((await w.run()).people).toEqual([])
    w.s.now = new Date(NOW + 2 * DAY)
    expect(w.lineOf(await w.run(), person)?.outcome).toBe('removed')
  })
})

describe('the report', () => {
  it('is stored under the day of the run and names people by number alone', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    await w.run({ removing: false })
    const text = (await w.bucket.memory.get(reportKey('2028-03-01'))) ?? ''
    expect((JSON.parse(text) as SweepReport).people[0]).toMatchObject({
      person,
      outcome: 'would-remove',
      daysWithoutAccess: 91,
    })
    expect(text).not.toMatch(/@/)
  })

  it('ages out with the backups, and is nobody’s newest backup to keep', () => {
    const objects = ['2028-02-15', '2028-02-16'].map((day) => ({ key: reportKey(day), size: 10 }))
    expect(keysOlderThan(objects, 14, '2028-03-01', new Set(['u1']))).toEqual([reportKey('2028-02-15')])
  })
})

describe('what one run asks of D1', () => {
  it(`writes at most ${MAX_CLOCK_WRITES} clocks, and the rest the next night`, async () => {
    const insert = w.sqlite.prepare(
      `INSERT INTO users (email, welcomed_at, created_at) VALUES ('person@example.com', ?, ?)`,
    )
    for (let i = 0; i <= MAX_CLOCK_WRITES; i += 1) insert.run(iso(NOW - (i + 1) * DAY), iso(NOW - (i + 1) * DAY))
    const first = await w.run({ removing: false })
    expect(first.clocks).toMatchObject({ set: MAX_CLOCK_WRITES, unfinished: true })
    const second = await w.run({ removing: false })
    expect(second.clocks).toMatchObject({ set: 1, unfinished: false })
  })

  it(`with more due than the limit, counts only the first ${MAX_COUNTED_WAITING}`, async () => {
    const insert = w.sqlite.prepare(
      `INSERT INTO users (email, not_entitled_since, welcomed_at, created_at) VALUES ('person@example.com', ?, ?, ?)`,
    )
    for (let i = 0; i <= MAX_COUNTED_WAITING; i += 1)
      insert.run(iso(NOW - (91 + i) * DAY), iso(NOW - 400 * DAY), iso(NOW - 400 * DAY))
    const { people } = await w.run({ removing: false })
    expect(people).toHaveLength(MAX_COUNTED_WAITING + 1)
    expect(people.filter((p) => p.payments === 0)).toHaveLength(MAX_COUNTED_WAITING)
    expect(people.at(-1)).toMatchObject({ outcome: 'waiting', payments: null, tags: null, readFirst: false })
  })
})
