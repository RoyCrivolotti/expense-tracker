// @vitest-environment node
/**
 * An error in the sweep, wherever it comes: one person's error leaves everyone else decided, the report is stored
 * whatever happens, and it says who was removed and who was not decided. The database is made to fail where each case
 * says, as D1 would, by rejecting the read or the batch.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sweepEntitlements } from '#functions/_shared/sweep/entitlementSweep.ts'
import { reportKey, summary, type SweepReport } from '#functions/_shared/sweep/sweepReport.ts'
import { createSweepWorld, DAY, type SweepWorld } from '#functions/_shared/testing/sweepWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'

/** The 15th of July 2029, at twenty past three in the morning UTC. */
const NOW = Date.UTC(2029, 6, 15, 3, 20)

let w: SweepWorld

beforeEach(() => {
  // Cleared each time: the logs are read by some tests, and a spy keeps the calls of the tests before.
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level)
      .mockImplementation(() => undefined)
      .mockClear()
  }
  const sqlite = migratedDatabase()
  w = createSweepWorld({ sqlite, d1: sqliteD1(sqlite, newStats()) }, NOW)
})

type Fails = (
  sql: string,
  args: readonly unknown[],
) => boolean

const injected = () => new Error('D1_ERROR: injected for the test')

/** A statement that rejects whenever `fails` says so, for its own SQL and the values bound to it. */
function failingStatement(
  inner: D1PreparedStatement,
  sql: string,
  args: readonly unknown[],
  fails: Fails,
): D1PreparedStatement {
  const or = <T>(call: () => Promise<T>) => (fails(sql, args) ? Promise.reject(injected()) : call())
  const statement = {
    sql,
    args,
    bind: (...values: unknown[]) => failingStatement(inner.bind(...values), sql, values, fails),
    first: (column?: string) => or(() => (column === undefined ? inner.first() : inner.first(column))),
    all: () => or(() => inner.all()),
    raw: () => or(() => inner.raw()),
    run: () => or(() => inner.run()),
  }
  return statement as unknown as D1PreparedStatement
}

/** What a batch does: goes through, fails with nothing written, or is written and its reply lost. */
type BatchFate = 'through' | 'fails' | 'reply-lost'

function failing(
  fails: Fails,
  fate: (
    first: readonly unknown[],
    size: number,
  ) => BatchFate = () => 'through',
  afterLost: () => void = () => undefined,
): (d1: D1Database) => D1Database {
  return (d1) =>
    ({
      prepare: (sql: string) => failingStatement(d1.prepare(sql), sql, [], fails),
      batch: async (statements: D1PreparedStatement[]) => {
        const first = (statements[0] as unknown as { args: readonly unknown[] }).args
        const what = fate(first, statements.length)
        if (what === 'fails') throw injected()
        const out = await d1.batch(statements)
        if (what === 'reply-lost') {
          afterLost()
          throw injected()
        }
        return out
      },
    }) as unknown as D1Database
}

/** The removal's batch for `person`: the guard comes first, bound to them, and it is the only long batch. */
const removalOf =
  (person: number) =>
  (
    first: readonly unknown[],
    size: number,
  ): BatchFate =>
    size > 5 && first[0] === person ? 'fails' : 'through'

/** The read of their sign-ins comes after Apple is asked, just before the last checks. */
const signInsReadOf =
  (person: number) =>
  (
    sql: string,
    args: readonly unknown[],
  ) =>
    sql.includes('FROM user_identities WHERE user_id = ? ORDER BY') && args[0] === person

async function storedReport(): Promise<SweepReport> {
  const text = await w.bucket.memory.get(reportKey('2029-07-15'))
  expect(text).toBeTypeOf('string')
  return JSON.parse(text ?? '{}') as SweepReport
}

describe('an error with one person', () => {
  const PLACES = [
    ['first', 0],
    ['middle', 1],
    ['last', 2],
  ] as const

  describe.each([
    ['on', true],
    ['off', false],
  ])('removal %s', (_switch, removing) => {
    it.each(PLACES)('on the %s person: kept, said so, and everyone else decided', async (_place, at) => {
      const people = [91, 140, 365].map((days, i) => w.person({ clock: NOW - days * DAY - i * 3_600_000 }))
      const broken = people[at] as number
      const report = await w.run({ removing, db: failing(signInsReadOf(broken)) })
      expect(report.people.map((p) => p.person)).toEqual(people)
      for (const person of people) {
        const line = w.lineOf(report, person)
        if (person === broken) {
          expect(w.exists(person)).toBe(true)
          expect(line).toMatchObject({ outcome: 'kept', why: 'not decided: an error stopped it' })
          expect(line?.error).toBe('Error: D1_ERROR: injected for the test')
        } else {
          expect(w.exists(person)).toBe(!removing)
          expect(line?.outcome).toBe(removing ? 'removed' : 'would-remove')
          expect(line?.error).toBeUndefined()
        }
      }
      expect(await storedReport()).toEqual(report)
    })
  })

  it('the second person’s removal batch fails: the first stays removed, the third goes, and the night fails', async () => {
    const people = [95, 96, 97].map((days) => w.person({ clock: NOW - days * DAY }))
    await w.run({ removing: false })
    const env = {
      ...w.s.env,
      REMOVE_UNENTITLED: '1',
      DB: failing(() => false, removalOf(people[1] as number))(w.s.env.DB),
    }
    await expect(sweepEntitlements(env, true, () => w.s.now)).rejects.toThrow(
      /^sweep: removal on, 3 due, 2 removed, 0 would be, 0 to read first, 1 kept, 1 errors, /,
    )
    expect(people.map((p) => w.exists(p))).toEqual([false, true, false])
    const report = await storedReport()
    expect(report.people.map((p) => p.outcome)).toEqual(['removed', 'kept', 'removed'])
    expect(report.people[1]?.why).toBe('not decided: an error stopped it')
  })

  it('their batch is written and its reply lost, and the read after it fails: reported as removed, with the error', async () => {
    const person = w.person({ clock: NOW - 200 * DAY })
    let lost = false
    const db = failing(
      () => {
        if (!lost) return false
        lost = false
        return true
      },
      (first, size) => (size > 5 && first[0] === person ? 'reply-lost' : 'through'),
      () => (lost = true),
    )
    const report = await w.run({ db })
    expect(w.exists(person)).toBe(false)
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'removed',
      why: 'they are gone, though their removal ended in an error',
      error: 'Error: D1_ERROR: injected for the test',
    })
  })

  it.each([
    ['on', true],
    ['off', false],
  ])(
    'removal %s: they delete their account while being decided, then an error: never reported as removed',
    async (_switch, removing) => {
      const person = w.person({ clock: NOW - 150 * DAY })
      const other = w.person({ clock: NOW - 95 * DAY })
      const deleteThemself = failing((sql, args) => {
        if (!signInsReadOf(person)(sql, args)) return false
        w.sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(person)
        w.sqlite.prepare('DELETE FROM users WHERE id = ?').run(person)
        return true
      })
      const report = await w.run({ removing, db: deleteThemself })
      expect(w.exists(person)).toBe(false)
      expect(w.lineOf(report, person)).toMatchObject({
        outcome: 'kept',
        why: 'removed another way while an error stopped it',
        error: 'Error: D1_ERROR: injected for the test',
      })
      expect(w.lineOf(report, other)?.outcome).toBe(removing ? 'removed' : 'would-remove')
      expect(summary(report)).toMatch(new RegExp(`^sweep: removal ${_switch}, 2 due, ${removing ? 1 : 0} removed, `))
      expect(await storedReport()).toEqual(report)
    },
  )

  it('nothing about them can be read after the error: a line without counts, and read first if it would remove', async () => {
    const person = w.person({ clock: NOW - 120 * DAY })
    const other = w.person({ clock: NOW - 130 * DAY })
    const theirs = (args: readonly unknown[]) => args.some((a) => a === person || a === `[${person}]`)
    let down = false
    const report = await w.run({
      db: failing((sql, args) => {
        if (signInsReadOf(person)(sql, args)) down = true
        return down && theirs(args)
      }),
    })
    expect(w.lineOf(report, person)).toMatchObject({
      outcome: 'kept',
      why: 'not decided: an error stopped it, and whether they are still here could not be read',
      payments: null,
      subscriptions: null,
      tags: null,
      readFirst: false,
    })
    expect(w.lineOf(report, other)?.outcome).toBe('removed')
  })
})

describe('a step that fails as a whole', () => {
  it.each([
    ['the clocks', 'ORDER BY u.id LIMIT'],
    ['the removals', 'julianday(u.not_entitled_since) <= julianday(?)'],
  ])('%s: the report is stored, says so, and the night fails', async (step, sql) => {
    const person = w.person({ clock: NOW - 91 * DAY })
    const run = w.run({ db: failing((text) => text.includes(sql)) })
    await expect(run).rejects.toThrow('D1_ERROR: injected for the test')
    const report = await storedReport()
    expect(report.failed).toBe(
      `${step} failed (Error: D1_ERROR: injected for the test): nobody after it was decided; removed before it: nobody`,
    )
    expect(report.people).toEqual([])
    expect(w.exists(person)).toBe(true)
  })

  it('asking Apple again: the same, and the clocks and the removals never run', async () => {
    const person = w.person({ clock: NOW - 91 * DAY })
    w.row(person, { id: '2000000000000731', status: 2, checked: NOW - 30 * DAY })
    const run = w.run({ db: failing((text) => text.includes("s.environment = 'Production'")) })
    await expect(run).rejects.toThrow('injected')
    const report = await storedReport()
    expect(report.failed).toMatch(/^asking Apple again failed /)
    expect(report.clocks.looked).toBe(0)
  })

  it.each([
    ['asking Apple again', "s.environment = 'Production'"],
    ['the removals', 'julianday(u.not_entitled_since) <= julianday(?)'],
  ])('%s fails and storing the report fails too: a log line still names the step', async (step, sql) => {
    const person = w.person({ clock: NOW - 91 * DAY })
    w.row(person, { id: '2000000000000732', status: 2, checked: NOW - 30 * DAY })
    vi.spyOn(w.bucket.binding, 'put').mockRejectedValue(new Error('R2 down'))
    await expect(w.run({ db: failing((text) => text.includes(sql)) })).rejects.toThrow('R2 down')
    const logged = vi.mocked(console.error).mock.calls.map((call) => String(call[0]))
    expect(logged).toContain(
      `sweep: ${step} failed (Error: D1_ERROR: injected for the test): nobody after it was decided; ` +
        'removed before it: nobody',
    )
    expect(w.exists(person)).toBe(true)
  })
})

describe('a run cut off during a removal', () => {
  it('the log already names the person when their batch is written, and never does with the switch off', async () => {
    const people = [91, 200].map((days, i) => w.person({ clock: NOW - days * DAY - i * 3_600_000 }))
    const warned = () => vi.mocked(console.warn).mock.calls.map((call) => String(call[0]))
    const atBatch = new Map<number, string[]>()
    const watching = failing(
      () => false,
      (first, size) => {
        if (size > 5 && typeof first[0] === 'number') atBatch.set(first[0], warned())
        return 'through'
      },
    )
    await w.run({ removing: false, db: watching })
    expect(warned().filter((text) => text.includes('removing now'))).toEqual([])
    expect(atBatch.size).toBe(0)
    await w.run({ db: watching })
    for (const person of people) {
      expect(w.exists(person)).toBe(false)
      const before = atBatch.get(person) ?? []
      expect(before.filter((text) => text.startsWith(`sweep: person ${person},`))).toEqual([
        expect.stringMatching(/: would-remove \(REMOVE_UNENTITLED is not set\)$/),
        expect.stringMatching(/: removing now \(90 days without access\)$/),
      ])
    }
  })
})
