// @vitest-environment node
/**
 * Keel's free month through the real routes over the real migrations: signing up as the sign-in code does, starting a
 * ledger, the status answer, a write through the real guard, and removal through `removeUser`, at every moment that
 * matters. Each case reads all that the screens read: the status's `freeMonth` before and after the start, the
 * entitlement's state, end and removal date, and whether a write goes through. Everyone and every date is made up.
 */
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Env, ExpensesData } from '#functions/_shared/env.ts'
import { findOrCreateUser, type VouchedSignIn } from '#functions/_shared/auth/findUser.ts'
import { accountHash } from '#functions/_shared/auth/freeMonthNotes.ts'
import { RemovalRefused } from '#functions/_shared/auth/removalRefused.ts'
import { removeUser, type RunBatch } from '#functions/_shared/auth/removeUser.ts'
import { createSession } from '#functions/_shared/auth/sessions.ts'
import { monthEnd, endOfItsDay, yearAfter } from '#functions/_shared/entitlement/freeMonth.ts'
import { createExpenseWorld } from '#functions/_shared/testing/expenseWorld.ts'
import { TEST_NOTE_KEY, invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getStatus } from '../access/status'
import { onRequestPost as postCategory } from '../expenses/categories/index'
import { onRequestPost as start } from './welcome'

type Handler = PagesFunction<Env, string, ExpensesData>

const DAY = 24 * 60 * 60 * 1000
const plus = (
  at: Date,
  ms: number,
) => new Date(at.getTime() + ms)
const iso = (at: Date) => at.toISOString()

/** Begins of every kind: over a year end, the 31st, a leap year's February, the leap day, either side of midnight UTC. */
const BEGINS = [
  '2026-12-20T09:00:00.000Z',
  '2027-01-31T23:59:59.999Z',
  '2027-02-01T00:00:00.000Z',
  '2028-01-31T12:00:00.000Z',
  '2028-02-29T12:00:00.000Z',
].map((text) => new Date(text))
const FIRST = new Date('2026-12-20T09:00:00.000Z')
/** The same, with the text as the name of each case. */
const NAMED = BEGINS.map((began) => [began.toISOString(), began] as const)

let sqlite: DatabaseSync
let env: Env
let logged: string[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: FIRST })
  sqlite = migratedDatabase()
  env = withSessionHost(createExpenseWorld(sqlite, sqliteD1(sqlite, newStats())).env)
  logged = []
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const at = (when: Date) => vi.setSystemTime(when)

/** `env` with the note key as given, or with none at all. */
function keyed(key: string | undefined): Env {
  const rest = { ...env }
  delete rest.FREE_MONTH_NOTE_KEY
  return key === undefined ? rest : { ...rest, FREE_MONTH_NOTE_KEY: key }
}

function google(n = 1): VouchedSignIn {
  return {
    provider: 'google',
    subject: `google-subject-${n}`,
    email: `person.${n}@example.com`,
    emailVerified: true,
    hostedDomain: null,
    emailIsRelay: false,
    appleTeamId: null,
    refreshToken: null,
  }
}

function apple(n = 1): VouchedSignIn {
  return { ...google(n), provider: 'apple', subject: `apple-subject-${n}`, email: null, appleTeamId: 'FAKETEAM00' }
}

/** Signs in as the sign-in code does: a sign-in nobody has is a new person. Answers their number. */
async function signUp(signIn: VouchedSignIn = google()): Promise<number> {
  const found = await findOrCreateUser(env.DB, signIn, new Date())
  if (found.kind !== 'created' && found.kind !== 'found') throw new Error(`not signed up: ${found.kind}`)
  return found.userId
}

/** A second sign-in on the same person, as linking leaves it. */
function addSignIn(
  userId: number,
  signIn: VouchedSignIn,
): void {
  sqlite
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
    )
    .run(signIn.provider, signIn.subject, userId, `handle-${signIn.subject}`, iso(new Date()), iso(new Date()))
}

const tokenOf = async (userId: number) =>
  (await createSession(env.DB, { userId, provider: 'google', surface: 'web' })).token

const ask = (
  token: string,
  handler: Handler,
  path: string,
  method = 'GET',
  body?: unknown,
) =>
  invokeAsSession(handler, env, {
    token,
    path,
    method,
    ...(body === undefined ? {} : { body }),
    headers: { 'sec-fetch-site': 'same-origin' },
  })

const press = (token: string) => ask(token, start, '/api/auth/welcome', 'POST', {})

interface Status {
  isNew: boolean
  freeMonth?: { state: string; began?: string; ends?: string }
  entitlement?: { state: string; entitled: boolean; until: string | null; removeAfter: string | null }
}

let written = 0

/** Everything the screens read of the month, as of now. */
async function readings(token: string) {
  const status = await (await ask(token, getStatus, '/api/access/status')).json<Status>()
  written += 1
  const category = { name: `Food ${written}`, monthlyBudgetCents: 1000, sortOrder: written }
  const write = await ask(token, postCategory, '/api/expenses/categories', 'POST', category)
  const { state, entitled, until, removeAfter } = status.entitlement ?? {}
  return {
    isNew: status.isNew,
    freeMonth: status.freeMonth,
    entitlement: { state, entitled, until, removeAfter },
    write: write.status === 402 ? 'refused' : write.status < 300 ? 'saved' : `status ${write.status}`,
  }
}

const running = (began: Date) => ({ state: 'running', began: iso(began), ends: iso(monthEnd(began)) })
const over = (began: Date) => ({ state: 'over', began: iso(began), ends: iso(monthEnd(began)) })
const inMonth = (began: Date) => ({
  state: 'free_month',
  entitled: true,
  until: iso(monthEnd(began)),
  removeAfter: null,
})
const monthOver = (
  began: Date,
  clock: Date,
) => ({
  state: 'free_month_over',
  entitled: false,
  until: iso(monthEnd(began)),
  removeAfter: iso(plus(clock, 90 * DAY)),
})

const run: RunBatch = (statements) => env.DB.batch(statements)
const remove = (userId: number) => removeUser(env, userId, { way: 'asked' }, run)
const notes = () =>
  sqlite.prepare('SELECT account_hash, began_at, delete_at FROM free_month_notes ORDER BY account_hash').all()
const userRow = (id: number) =>
  sqlite.prepare('SELECT free_month_began_at, not_entitled_since FROM users WHERE id = ?').get(id)

/** A person who signed up and started at `began`, and was removed at `removed`. Answers the token of nobody. */
async function hadMonth(
  began: Date,
  removed: Date,
  signIn = google(),
): Promise<void> {
  at(began)
  const id = await signUp(signIn)
  expect((await press(await tokenOf(id))).status).toBe(200)
  at(removed)
  await remove(id)
}

/** Back with `signIn` at `when`: signed up again, not started. */
async function back(
  when: Date,
  signIn = google(),
): Promise<{ id: number; token: string }> {
  at(when)
  const id = await signUp(signIn)
  return { id, token: await tokenOf(id) }
}

describe('a new person', () => {
  it.each(NAMED)(
    'starting at %s has a month to the same moment a calendar month on, then looks only',
    async (_, began) => {
      at(began)
      const id = await signUp()
      const token = await tokenOf(id)
      expect(await readings(token)).toMatchObject({ isNew: true, freeMonth: { state: 'none' }, write: 'status 409' })

      expect((await press(token)).status).toBe(200)
      expect(userRow(id)).toEqual({ free_month_began_at: iso(began), not_entitled_since: null })
      const during = { isNew: false, freeMonth: running(began), entitlement: inMonth(began), write: 'saved' }
      expect(await readings(token)).toEqual(during)
      at(plus(monthEnd(began), -1))
      expect(await readings(token)).toEqual(during)

      at(monthEnd(began))
      expect(await readings(token)).toEqual({
        isNew: false,
        freeMonth: over(began),
        entitlement: monthOver(began, monthEnd(began)),
        write: 'refused',
      })
    },
  )

  it('pressing twice at once begins one month, and pressing later moves nothing', async () => {
    const began = FIRST
    at(began)
    const id = await signUp()
    const [one, two] = [await tokenOf(id), await tokenOf(id)]
    const answers = await Promise.all([press(one), press(two)])
    expect(answers.map((answer) => answer.status)).toEqual([200, 200])
    expect(logged.filter((line) => line.includes('ledger-started'))).toHaveLength(1)
    at(plus(began, 3 * DAY))
    expect((await press(one)).status).toBe(200)
    expect(userRow(id)).toEqual({ free_month_began_at: iso(began), not_entitled_since: null })
  })
})

describe('somebody with the free mark', () => {
  it('back with a month that is over gets no clock at the start, while somebody without the mark does', async () => {
    await hadMonth(FIRST, plus(FIRST, DAY), google(22))
    await hadMonth(FIRST, plus(FIRST, DAY), google(23))
    const comes = plus(FIRST, 60 * DAY)
    const free = await back(comes, google(22))
    sqlite.prepare("UPDATE users SET free_reason = 'family' WHERE id = ?").run(free.id)
    const plain = await back(comes, google(23))
    for (const { token } of [free, plain]) expect((await press(token)).status).toBe(200)
    expect(userRow(free.id)).toEqual({ free_month_began_at: iso(endOfItsDay(FIRST)), not_entitled_since: null })
    expect(userRow(plain.id)).toEqual({ free_month_began_at: iso(endOfItsDay(FIRST)), not_entitled_since: iso(comes) })
    expect(await readings(free.token)).toMatchObject({ entitlement: { state: 'free', entitled: true }, write: 'saved' })
  })
})

describe.each(NAMED)('somebody whose month began at %s, removed, and back with the same sign-in', (_, began) => {
  const ends = monthEnd(began)
  /** The begin a note keeps: the end of its UTC day, which keeps the date and only adds. */
  const kept = endOfItsDay(began)

  it('within the month keeps the days left, and no more', async () => {
    await hadMonth(began, plus(began, 3 * DAY))
    const { id, token } = await back(plus(began, 5 * DAY))
    expect(await readings(token)).toMatchObject({ isNew: true, freeMonth: running(kept), write: 'status 409' })

    expect((await press(token)).status).toBe(200)
    expect(userRow(id)).toEqual({ free_month_began_at: iso(kept), not_entitled_since: null })
    expect(await readings(token)).toEqual({
      isNew: false,
      freeMonth: running(kept),
      entitlement: inMonth(kept),
      write: 'saved',
    })
    expect(monthEnd(kept).getTime() - ends.getTime()).toBeGreaterThanOrEqual(0)
    expect(monthEnd(kept).getTime() - ends.getTime()).toBeLessThan(DAY)
    at(monthEnd(kept))
    expect(await readings(token)).toMatchObject({ entitlement: monthOver(kept, monthEnd(kept)), write: 'refused' })
  })

  it('on the month’s last millisecond keeps the rest, which ends no earlier than the first month did', async () => {
    await hadMonth(began, plus(began, DAY))
    const { token } = await back(plus(ends, -1))
    expect(await readings(token)).toMatchObject({ freeMonth: running(kept) })
    expect((await press(token)).status).toBe(200)
    expect(await readings(token)).toMatchObject({ entitlement: inMonth(kept), write: 'saved' })
    at(plus(monthEnd(kept), -1))
    expect(await readings(token)).toMatchObject({ write: 'saved' })
    at(monthEnd(kept))
    expect(await readings(token)).toMatchObject({ freeMonth: over(kept), write: 'refused' })
  })

  it('after the month gets none, and the 90 days count from the start, not from the old month', async () => {
    await hadMonth(began, plus(began, 3 * DAY))
    const comes = plus(ends, 10 * DAY)
    const { id, token } = await back(comes)
    expect(await readings(token)).toMatchObject({ isNew: true, freeMonth: over(kept), write: 'status 409' })

    expect((await press(token)).status).toBe(200)
    expect(userRow(id)).toEqual({ free_month_began_at: iso(kept), not_entitled_since: iso(comes) })
    expect(await readings(token)).toEqual({
      isNew: false,
      freeMonth: over(kept),
      entitlement: monthOver(kept, comes),
      write: 'refused',
    })
  })

  it('a day before the year is up gets none; from the moment it is up, a new month', async () => {
    const removed = plus(ends, 20 * DAY)
    await hadMonth(began, removed)
    // A year, to the end of that day: never less than a year.
    const year = endOfItsDay(yearAfter(removed))
    expect(notes()).toHaveLength(1)
    expect(notes()[0]).toMatchObject({ began_at: iso(kept), delete_at: iso(year) })

    const before = await back(plus(year, -DAY))
    expect(await readings(before.token)).toMatchObject({ freeMonth: over(kept) })
    at(plus(year, -1))
    expect(await readings(before.token)).toMatchObject({ freeMonth: over(kept) })
    await remove(before.id)

    // The daily clean-up has not run: a note past its day counts as gone all the same.
    const after = await back(year)
    expect(notes()).toHaveLength(1)
    expect(await readings(after.token)).toMatchObject({ freeMonth: { state: 'none' } })
    expect((await press(after.token)).status).toBe(200)
    expect(await readings(after.token)).toEqual({
      isNew: false,
      freeMonth: running(year),
      entitlement: inMonth(year),
      write: 'saved',
    })
  })

  it('back, started, removed again and back once more keeps the first month, and the later year', async () => {
    const first = plus(began, 3 * DAY)
    await hadMonth(began, first)
    const again = await back(plus(began, 10 * DAY))
    expect((await press(again.token)).status).toBe(200)
    const second = plus(ends, 100 * DAY)
    at(second)
    await remove(again.id)
    expect(notes()).toEqual([
      expect.objectContaining({ began_at: iso(kept), delete_at: iso(endOfItsDay(yearAfter(second))) }),
    ])

    // A day past the first removal's year, still inside the second's.
    const last = await back(plus(endOfItsDay(yearAfter(first)), DAY))
    expect(await readings(last.token)).toMatchObject({ freeMonth: over(kept) })
    expect((await press(last.token)).status).toBe(200)
    expect(await readings(last.token)).toMatchObject({ entitlement: { state: 'free_month_over' }, write: 'refused' })
  })
})

describe('the note', () => {
  it('is per sign-in: every sign-in of the account is noted, and either one back gets no month', async () => {
    const began = FIRST
    at(began)
    const id = await signUp(google(4))
    addSignIn(id, apple(4))
    expect((await press(await tokenOf(id))).status).toBe(200)
    at(plus(began, 2 * DAY))
    await remove(id)
    const hashes = await Promise.all([google(4), apple(4)].map((signIn) => accountHash(TEST_NOTE_KEY, signIn)))
    expect(notes().map((row) => (row as { account_hash: string }).account_hash)).toEqual(hashes.sort())

    for (const signIn of [apple(4), google(4)]) {
      const { id: again, token } = await back(plus(began, 5 * DAY), signIn)
      expect(await readings(token)).toMatchObject({ freeMonth: running(endOfItsDay(began)) })
      await remove(again)
    }
    const stranger = await back(plus(began, 5 * DAY), google(5))
    expect(await readings(stranger.token)).toMatchObject({ freeMonth: { state: 'none' } })
  })

  it('is kept with the earlier begin when two accounts that had months leave notes on one sign-in', async () => {
    const [early, late] = [FIRST, plus(FIRST, 40 * DAY)]
    await hadMonth(early, plus(early, DAY), apple(6))
    sqlite.exec("UPDATE free_month_notes SET began_at = '2026-11-01T00:00:00.000Z'")
    const { id, token } = await back(late, apple(6))
    expect((await press(token)).status).toBe(200)
    expect(userRow(id)).toMatchObject({ free_month_began_at: '2026-11-01T00:00:00.000Z' })
    sqlite.exec(`UPDATE users SET free_month_began_at = '${iso(late)}' WHERE id = ${id}`)
    await remove(id)
    expect(notes()).toEqual([expect.objectContaining({ began_at: '2026-11-01T00:00:00.000Z' })])
  })

  it('is per provider: the same id at Google and at Apple is two sign-ins, and only the noted one gets no month', async () => {
    const same = { subject: 'the-same-id' }
    await hadMonth(FIRST, plus(FIRST, DAY), { ...google(20), ...same })
    expect(await accountHash(TEST_NOTE_KEY, { provider: 'google', ...same })).not.toBe(
      await accountHash(TEST_NOTE_KEY, { provider: 'apple', ...same }),
    )
    const other = await back(plus(FIRST, 2 * DAY), { ...apple(20), ...same })
    expect(await readings(other.token)).toMatchObject({ freeMonth: { state: 'none' } })
    const noted = await back(plus(FIRST, 2 * DAY), { ...google(20), ...same })
    expect(await readings(noted.token)).toMatchObject({ freeMonth: { state: 'running' } })
  })

  it('written again, keeps the later day to go', async () => {
    await hadMonth(FIRST, plus(FIRST, DAY), google(21))
    sqlite.exec("UPDATE free_month_notes SET delete_at = '2029-06-30T23:59:59.999Z'")
    const again = await back(plus(FIRST, 2 * DAY), google(21))
    expect((await press(again.token)).status).toBe(200)
    await remove(again.id)
    expect(notes()).toEqual([expect.objectContaining({ delete_at: '2029-06-30T23:59:59.999Z' })])
  })

  it('is nothing for a sign-in that never started', async () => {
    at(FIRST)
    await remove(await signUp())
    expect(notes()).toEqual([])
    const { token } = await back(plus(FIRST, DAY))
    expect(await readings(token)).toMatchObject({ freeMonth: { state: 'none' } })
  })

  it('names nobody: no provider id, address, number or time to the millisecond, and another key is refused', async () => {
    const began = FIRST
    await hadMonth(began, plus(began, DAY), google(7))
    const kept = JSON.stringify(notes())
    for (const theirs of ['google-subject-7', 'person.7@example.com', '@', '"u']) expect(kept).not.toContain(theirs)
    expect(notes().map((row) => (row as { account_hash: string }).account_hash)).toEqual([
      expect.stringMatching(/^[0-9a-f]{64}$/),
    ])

    expect(notes()).toEqual([
      expect.objectContaining({ began_at: '2026-12-20T23:59:59.999Z', delete_at: '2027-12-21T23:59:59.999Z' }),
    ])

    // Under another key the note would never be found: the status promises nothing rather than a new month.
    env = keyed(`${TEST_NOTE_KEY}-rolled`)
    const { token } = await back(plus(began, 2 * DAY), google(7))
    expect(await readings(token)).toMatchObject({ isNew: true, freeMonth: undefined })
    expect((await press(token)).status).toBe(503)
  })

  it('is written by an operator’s removal too, and the old address’s removal of a ledger with no row writes none', async () => {
    const began = FIRST
    at(began)
    const id = await signUp(google(8))
    expect((await press(await tokenOf(id))).status).toBe(200)
    await removeUser(env, id, { way: 'operator' }, run)
    expect(notes()).toHaveLength(1)
  })
})

describe('a removal racing a start, and a sign-in added during a removal', () => {
  const began = FIRST

  it('a start that lands between the removal’s reads and its batch undoes the batch; the next removal notes the month', async () => {
    at(began)
    const id = await signUp()
    const token = await tokenOf(id)
    const before = notes()
    const racing: RunBatch = async (statements) => {
      expect((await press(token)).status).toBe(200)
      return env.DB.batch(statements)
    }
    await expect(removeUser(env, id, { way: 'asked' }, racing)).rejects.toThrow(/integer overflow/)
    expect(userRow(id)).toEqual({ free_month_began_at: iso(began), not_entitled_since: null })
    expect(notes()).toEqual(before)

    await remove(id)
    expect(notes()).toEqual([expect.objectContaining({ began_at: iso(endOfItsDay(began)) })])
  })

  it('a start after the removal finds nobody', async () => {
    at(began)
    const id = await signUp()
    const token = await tokenOf(id)
    await remove(id)
    expect((await press(token)).status).toBe(401)
    expect(notes()).toEqual([])
  })

  it('a sign-in added between the reads and the batch undoes it, so no sign-in goes without its note', async () => {
    at(began)
    const id = await signUp(google(9))
    expect((await press(await tokenOf(id))).status).toBe(200)
    const adding: RunBatch = async (statements) => {
      addSignIn(id, apple(9))
      return env.DB.batch(statements)
    }
    await expect(removeUser(env, id, { way: 'asked' }, adding)).rejects.toThrow(/integer overflow/)
    expect(notes()).toEqual([])
    await remove(id)
    expect(notes()).toHaveLength(2)
  })

  it('a sign-in taken away between the reads and the batch undoes it too', async () => {
    at(began)
    const id = await signUp(google(10))
    addSignIn(id, apple(10))
    expect((await press(await tokenOf(id))).status).toBe(200)
    const taking: RunBatch = async (statements) => {
      sqlite.prepare("DELETE FROM user_identities WHERE provider = 'apple' AND user_id = ?").run(id)
      return env.DB.batch(statements)
    }
    await expect(removeUser(env, id, { way: 'asked' }, taking)).rejects.toThrow(/integer overflow/)
    expect(notes()).toEqual([])
  })
})

describe('a sign-in removed in Settings, while the account stays', () => {
  it('leaves the same note: a new account with that sign-in gets no new month', async () => {
    const { noteStatements } = await import('#functions/_shared/auth/freeMonthNotes.ts')
    const began = FIRST
    at(began)
    const id = await signUp(google(11))
    addSignIn(id, apple(11))
    expect((await press(await tokenOf(id))).status).toBe(200)
    at(plus(began, 4 * DAY))
    // What removing the sign-in will run, in one batch, when it is built.
    await env.DB.batch([
      ...(await noteStatements(env.DB, TEST_NOTE_KEY, id, [apple(11)], new Date())),
      env.DB.prepare("DELETE FROM user_identities WHERE provider = 'apple' AND user_id = ?").bind(id),
    ])
    const { token } = await back(plus(began, 6 * DAY), apple(11))
    expect(await readings(token)).toMatchObject({ isNew: true, freeMonth: running(endOfItsDay(began)) })
    expect((await press(token)).status).toBe(200)
    at(monthEnd(endOfItsDay(began)))
    expect(await readings(token)).toMatchObject({ entitlement: { state: 'free_month_over' }, write: 'refused' })
  })
})

describe('without a key that can be used: missing, too short, or not the recorded one', () => {
  const everything = () =>
    Object.fromEntries(
      (
        sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sessions'").all() as {
          name: string
        }[]
      ).map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]),
    )

  /** Somebody else started first, so the database has the test key recorded. */
  async function recorded(): Promise<void> {
    const first = await signUp(google(30))
    expect((await press(await tokenOf(first))).status).toBe(200)
  }

  it.each([
    ['unset', undefined, 'is not set', false],
    ['empty', '  ', 'is not set', false],
    ['31 characters', 'x'.repeat(31), 'is too short', false],
    ['not the recorded one', `${TEST_NOTE_KEY}-another`, 'is not the key this database keeps', true],
  ])(
    '%s: no ledger starts, the status promises no month, and the log says what is wrong',
    async (_, key, says, first) => {
      at(FIRST)
      if (first) await recorded()
      const id = await signUp()
      const token = await tokenOf(id)
      env = keyed(key)
      const before = everything()
      const refused = await press(token)
      expect(refused.status).toBe(503)
      expect(await refused.json()).toMatchObject({ code: 'not_set_up' })
      expect(everything()).toEqual(before)
      expect(logged.filter((line) => line.includes(says))).toHaveLength(1)

      const status = await (await ask(token, getStatus, '/api/access/status')).json<Status>()
      expect(status).toMatchObject({ isNew: true, entitlement: { entitled: false } })
      expect(status).not.toHaveProperty('freeMonth')
      // The status read says it too, as what it could not read.
      expect(logged.at(-1)).toContain(says)
    },
  )

  it('the first start records the key, and a status read before it records nothing', async () => {
    at(FIRST)
    const token = await tokenOf(await signUp())
    const keyRow = () => sqlite.prepare('SELECT check_value, recorded_at FROM free_month_key').all()
    expect(await readings(token)).toMatchObject({ freeMonth: { state: 'none' } })
    expect(keyRow()).toEqual([])
    expect((await press(token)).status).toBe(200)
    const [row] = keyRow() as { check_value: string; recorded_at: string }[]
    expect(keyRow()).toHaveLength(1)
    expect(row?.check_value).toMatch(/^[0-9a-f]{64}$/)
    expect(row?.recorded_at).toBe(iso(FIRST))
    // It is not the key, nor the hash any note is kept under.
    expect(JSON.stringify(keyRow())).not.toContain(TEST_NOTE_KEY)
    expect(keyRow()[0]).not.toMatchObject({ check_value: await accountHash(TEST_NOTE_KEY, google()) })
  })

  it('changing the key on purpose: emptying both tables forgets the notes, and the next start records the new key', async () => {
    await hadMonth(FIRST, plus(FIRST, DAY), google(31))
    env = keyed(`${TEST_NOTE_KEY}-the-next-one`)
    const back1 = await back(plus(FIRST, 2 * DAY), google(31))
    expect((await press(back1.token)).status).toBe(503)
    sqlite.exec('DELETE FROM free_month_key; DELETE FROM free_month_notes')
    expect(await readings(back1.token)).toMatchObject({ freeMonth: { state: 'none' } })
    expect((await press(back1.token)).status).toBe(200)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM free_month_key').get()).toEqual({ n: 1 })
  })

  it('a removal with a key that is not the recorded one is refused, and nothing is written', async () => {
    at(FIRST)
    const started = await signUp(google(32))
    expect((await press(await tokenOf(started))).status).toBe(200)
    env = keyed(`${TEST_NOTE_KEY}-another`)
    const before = everything()
    const error = await remove(started).catch((e: unknown) => e)
    expect(error).toMatchObject({ why: 'wrong-note-key' })
    expect((error as Error).message).toContain('not the key this database keeps its notes under')
    expect(everything()).toEqual(before)
  })

  it('nobody whose month began is removed, and nothing is written; somebody who never started is', async () => {
    at(FIRST)
    const started = await signUp(google(12))
    expect((await press(await tokenOf(started))).status).toBe(200)
    const never = await signUp(google(13))
    env = keyed(undefined)
    const before = everything()
    const error = await remove(started).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RemovalRefused)
    expect(error).toMatchObject({ why: 'no-note-key' })
    expect((error as Error).message).toContain('FREE_MONTH_NOTE_KEY is not set or too short')
    expect(everything()).toEqual(before)

    await remove(never)
    expect(userRow(never)).toBeUndefined()
  })

  it('a started person’s own month still reads, since it needs no key', async () => {
    at(FIRST)
    const id = await signUp()
    const token = await tokenOf(id)
    expect((await press(token)).status).toBe(200)
    env = keyed(undefined)
    expect(await readings(token)).toMatchObject({ freeMonth: running(FIRST), write: 'saved' })
  })
})
