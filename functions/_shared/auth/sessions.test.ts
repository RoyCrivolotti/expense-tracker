// @vitest-environment node
// Sessions over the real migrations. Every token is made by the code under test at run time.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import {
  SESSION_LIFETIME_MS,
  createSession,
  endAllSessions,
  endSession,
  endSessionsOfRemovedPerson,
  hashSessionToken,
  liveSessionCount,
  readSession,
  type Surface,
} from './sessions'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const PHONE_IDLE = 60 * DAY
/** The stored limit: 60 days, and the day a use may go unwritten. */
const PHONE_LIMIT = 61 * DAY
const START = new Date('2027-03-01T09:00:00.000Z')
const later = (ms: number) => new Date(START.getTime() + ms)

let sqlite: DatabaseSync
let db: D1Database
let ana: number
let ben: number

function addUser(email: string): number {
  const row = sqlite
    .prepare("INSERT INTO users (email, created_at) VALUES (?, '2027-01-01 00:00:00') RETURNING id")
    .get(email) as { id: number }
  return row.id
}

function row(tokenHash: string) {
  return sqlite.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as
    Record<string, string | number | null> | undefined
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
  ana = addUser('ana@example.com')
  ben = addUser('ben@example.com')
})

const open = (
  userId: number,
  at: Date = START,
  surface: Surface = 'web',
) => createSession(db, { userId, provider: 'google', surface }, at)

describe('createSession', () => {
  it('gives a 43-character token and stores only its hash', async () => {
    const { token, tokenHash } = await open(ana)

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(tokenHash).toBe(await hashSessionToken(token))
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/)
    const stored = JSON.stringify(sqlite.prepare('SELECT * FROM sessions').all())
    expect(stored).not.toContain(token)
  })

  it('dates the row: idle limit 61 days on, absolute limit a year on', async () => {
    const { tokenHash } = await open(ana)

    expect(row(tokenHash)).toMatchObject({
      user_id: ana,
      provider: 'google',
      surface: 'web',
      created_at: START.toISOString(),
      last_seen_at: START.toISOString(),
      idle_expires_at: later(PHONE_LIMIT).toISOString(),
      expires_at: later(SESSION_LIFETIME_MS).toISOString(),
      ended_at: null,
    })
  })

  it('never gives the same token twice', async () => {
    const tokens = new Set<string>()
    for (let i = 0; i < 20; i++) tokens.add((await open(ana)).token)
    expect(tokens.size).toBe(20)
  })
})

describe('readSession', () => {
  it('finds the live session and its person', async () => {
    const { token } = await open(ana)

    const read = await readSession(db, token, later(DAY / 2))
    expect(read.kind).toBe('live')
    expect(read.kind === 'live' && read.user).toMatchObject({ id: ana, email: 'ana@example.com' })
  })

  it('knows no token it did not make', async () => {
    await open(ana)
    const { token } = await open(ben)
    sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(ben)

    expect(await readSession(db, token, START)).toEqual({ kind: 'unknown' })
  })

  it('moves last_seen_at at most once a day', async () => {
    const { token, tokenHash } = await open(ana)

    await readSession(db, token, later(DAY - 1))
    expect(row(tokenHash)?.last_seen_at).toBe(START.toISOString())

    await readSession(db, token, later(DAY))
    expect(row(tokenHash)).toMatchObject({
      last_seen_at: later(DAY).toISOString(),
      idle_expires_at: later(DAY + PHONE_LIMIT).toISOString(),
    })

    await readSession(db, token, later(2 * DAY - 1))
    expect(row(tokenHash)?.last_seen_at).toBe(later(DAY).toISOString())
  })

  it('answers unknown for a session unused past its limit, and keeps its row', async () => {
    const { token, tokenHash } = await open(ana)

    expect((await readSession(db, token, later(PHONE_LIMIT - 1))).kind).toBe('live')
    const { token: idle, tokenHash: idleHash } = await open(ana)
    expect(await readSession(db, idle, later(PHONE_LIMIT))).toEqual({ kind: 'unknown' })
    expect(row(idleHash)).toMatchObject({ user_id: ana, ended_at: null })
    expect(row(tokenHash)).toBeDefined()
  })

  it('lets signing out everywhere, or a removal, reach a session that had already been told it ran out', async () => {
    const phone = await open(ana)
    const tablet = await open(ben)
    const back = later(PHONE_LIMIT + DAY)
    expect(await readSession(db, phone.token, back)).toEqual({ kind: 'unknown' })
    expect(await readSession(db, tablet.token, back)).toEqual({ kind: 'unknown' })
    await endAllSessions(db, ana, 'everywhere', back).run()
    await endSessionsOfRemovedPerson(db, ben, 'removed', back).run()

    expect(await readSession(db, phone.token, back)).toEqual({ kind: 'ended', why: 'everywhere' })
    expect(await readSession(db, tablet.token, back)).toEqual({ kind: 'ended', why: 'removed' })
  })

  it('answers unknown for a year-old session even if it was used every day', async () => {
    const { token, tokenHash } = await open(ana)
    for (let day = 30; day < 365; day += 30) await readSession(db, token, later(day * DAY))

    expect(await readSession(db, token, later(SESSION_LIFETIME_MS))).toEqual({ kind: 'unknown' })
    expect(row(tokenHash)?.ended_at).toBeNull()
  })

  it('answers ended, with its word, for a session ended on purpose, and keeps the row', async () => {
    const { token, tokenHash } = await open(ana)
    await endSession(db, tokenHash, 'everywhere', later(DAY)).run()

    expect(await readSession(db, token, later(PHONE_IDLE + DAY))).toEqual({ kind: 'ended', why: 'everywhere' })
    expect(row(tokenHash)).toMatchObject({ ended_at: later(DAY).toISOString(), ended_why: 'everywhere' })
  })

  it('answers unknown for an ended session once it is a year old', async () => {
    const { token, tokenHash } = await open(ana)
    await endSession(db, tokenHash, 'signed-out', START).run()

    expect(await readSession(db, token, later(SESSION_LIFETIME_MS - 1))).toEqual({ kind: 'ended', why: 'signed-out' })
    expect(await readSession(db, token, later(SESSION_LIFETIME_MS))).toEqual({ kind: 'unknown' })
  })

  it('answers ended for a session whose person is gone, word or no word', async () => {
    const { token, tokenHash } = await open(ana)
    sqlite.prepare('UPDATE sessions SET user_id = NULL WHERE token_hash = ?').run(tokenHash)
    expect(await readSession(db, token, START)).toEqual({ kind: 'ended', why: null })

    sqlite.prepare("UPDATE sessions SET ended_why = 'not-a-word' WHERE token_hash = ?").run(tokenHash)
    expect(await readSession(db, token, START)).toEqual({ kind: 'ended', why: null })
  })

  it('treats a date it cannot read as passed, never as alive', async () => {
    const { token, tokenHash } = await open(ana)
    sqlite.prepare("UPDATE sessions SET idle_expires_at = 'soon' WHERE token_hash = ?").run(tokenHash)
    expect(await readSession(db, token, START)).toEqual({ kind: 'unknown' })

    const { token: other, tokenHash: otherHash } = await open(ana)
    sqlite.prepare("UPDATE sessions SET expires_at = '' WHERE token_hash = ?").run(otherHash)
    expect(await readSession(db, other, START)).toEqual({ kind: 'unknown' })
  })

  it('reads dates written by SQLite as UTC', async () => {
    const { token, tokenHash } = await open(ana)
    sqlite
      .prepare(
        "UPDATE sessions SET last_seen_at = '2027-03-01 09:00:00', idle_expires_at = '2027-03-01 09:00:01' WHERE token_hash = ?",
      )
      .run(tokenHash)

    expect((await readSession(db, token, START)).kind).toBe('live')
    expect(await readSession(db, token, later(1000))).toEqual({ kind: 'unknown' })
  })
})

/** `db`, with `between` run once, after a session has been read and before what was read is acted on. */
function pausedAfterRead(between: () => Promise<unknown>): D1Database {
  let waiting = true
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
    ({
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      run: () => statement.run(),
      first: async () => {
        const row = await statement.first()
        if (waiting) {
          waiting = false
          await between()
        }
        return row
      },
    }) as unknown as D1PreparedStatement
  return { prepare: (sql: string) => wrap(db.prepare(sql)) } as unknown as D1Database
}

describe('a session on a computer', () => {
  const onComputer = (at = START) => open(ana, at, 'computer')
  const kindAt = async (
    token: string,
    ms: number,
  ) => (await readSession(db, token, later(ms))).kind

  it('says it may go unused for 7 days, and any other for 60', async () => {
    for (const [surface, idleDays] of [
      ['computer', 7],
      ['web', 60],
      ['ios', 60],
    ] as const) {
      const { token } = await open(ana, START, surface)
      expect(await readSession(db, token, START), surface).toMatchObject({ kind: 'live', idleDays })
    }
  })

  it('says which sign-in made it, which decides whether a review session may go on', async () => {
    for (const provider of ['google', 'review'] as const) {
      const { token } = await createSession(db, { userId: ana, provider, surface: 'web' }, START)
      expect(await readSession(db, token, START)).toMatchObject({ kind: 'live', provider })
    }
  })

  it('used at 6 days 23 hours and again nearly 7 days later, is live both times', async () => {
    const { token } = await onComputer()
    const second = 6 * DAY + 23 * HOUR

    expect(await kindAt(token, second)).toBe('live')
    expect(await kindAt(token, second + 7 * DAY - 1)).toBe('live')
  })

  it('lasts 7 full days from the real last use, even one too soon after the last to be written', async () => {
    const { token, tokenHash } = await onComputer()
    const unwritten = HOUR - 1
    expect(await kindAt(token, unwritten)).toBe('live')
    expect(row(tokenHash)?.last_seen_at).toBe(START.toISOString())

    expect(await kindAt(token, unwritten + 7 * DAY)).toBe('live')
  })

  it('unused for 7 days exactly is live, and an hour later has run out', async () => {
    const atSeven = await onComputer()
    const after = await onComputer()

    expect(await kindAt(atSeven.token, 7 * DAY)).toBe('live')
    expect(await kindAt(after.token, 7 * DAY + HOUR - 1)).toBe('live')
    const { token } = await onComputer()
    expect(await readSession(db, token, later(7 * DAY + HOUR))).toEqual({ kind: 'unknown' })
  })

  it('writes its last use at most once an hour, and moves the limit with it', async () => {
    const { token, tokenHash } = await onComputer()
    await readSession(db, token, later(HOUR))
    const written = {
      last_seen_at: later(HOUR).toISOString(),
      idle_expires_at: later(7 * DAY + 2 * HOUR).toISOString(),
    }
    expect(row(tokenHash)).toMatchObject(written)

    await readSession(db, token, later(2 * HOUR - 1))
    expect(row(tokenHash)).toMatchObject(written)
  })

  it('is not kept by requests that are no use of it, however many, and a phone’s is by any', async () => {
    const { token, tokenHash } = await onComputer()
    const phone = await open(ana)
    const limit = row(tokenHash)?.idle_expires_at
    for (let hour = 1; hour <= 7 * 24; hour++) {
      expect((await readSession(db, token, later(hour * HOUR), false)).kind).toBe('live')
      await readSession(db, phone.token, later(hour * HOUR), false)
    }
    expect(row(tokenHash)).toMatchObject({ last_seen_at: START.toISOString(), idle_expires_at: limit })
    expect(await readSession(db, token, later(7 * DAY + HOUR), false)).toEqual({ kind: 'unknown' })
    expect(row(phone.tokenHash)?.last_seen_at).toBe(later(7 * DAY).toISOString())
  })

  it('ends at its year however often it is used', async () => {
    const { token } = await onComputer()
    for (let day = 5; day < 365; day += 5) expect(await kindAt(token, day * DAY), String(day)).toBe('live')

    expect(await kindAt(token, SESSION_LIFETIME_MS - 1)).toBe('live')
    expect(await readSession(db, token, later(SESSION_LIFETIME_MS))).toEqual({ kind: 'unknown' })
  })

  it('leaves a phone’s session live at 59 days, with 61 more from there', async () => {
    for (const surface of ['web', 'ios'] as const) {
      const { token, tokenHash } = await open(ana, START, surface)
      expect(await kindAt(token, 59 * DAY), surface).toBe('live')
      expect(row(tokenHash)?.idle_expires_at, surface).toBe(later(120 * DAY).toISOString())
    }
  })

  it('lasts 60 full days from the real last use, even one too soon after the last to be written', async () => {
    for (const surface of ['web', 'ios'] as const) {
      const { token, tokenHash } = await open(ana, START, surface)
      const unwritten = DAY - 1
      expect(await kindAt(token, unwritten), surface).toBe('live')
      expect(row(tokenHash)?.last_seen_at, surface).toBe(START.toISOString())

      expect(await kindAt(token, unwritten + PHONE_IDLE), surface).toBe('live')
      const { token: late } = await open(ana, START, surface)
      await kindAt(late, unwritten)
      expect(await readSession(db, late, later(PHONE_LIMIT)), surface).toEqual({ kind: 'unknown' })
    }
  })

  it('reads a row written before computers had a limit of their own as the 60 days it was given', async () => {
    const { token } = await open(ana)
    const hash = await hashSessionToken(token)
    sqlite.prepare('DELETE FROM sessions').run()
    sqlite
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at)
         VALUES (?, ?, 'google', 'web', ?, ?, ?, ?)`,
      )
      .run(
        hash,
        ana,
        START.toISOString(),
        START.toISOString(),
        later(60 * DAY).toISOString(),
        later(365 * DAY).toISOString(),
      )

    expect(await readSession(db, token, later(59 * DAY))).toMatchObject({ kind: 'live', idleDays: 60 })
  })

  it('gives a stored surface it does not know the short limit, a name every object has included', async () => {
    for (const surface of ['desktop', 'toString', '']) {
      const { token, tokenHash } = await open(ana)
      sqlite.prepare('UPDATE sessions SET surface = ? WHERE token_hash = ?').run(surface, tokenHash)

      expect(await readSession(db, token, later(DAY)), surface).toMatchObject({ kind: 'live', idleDays: 7 })
      expect(row(tokenHash)?.idle_expires_at, surface).toBe(later(8 * DAY + HOUR).toISOString())
    }
  })
})

describe('two requests at once', () => {
  it('at the moment of renewal are both live, and the later write does not undo the first', async () => {
    const { token, tokenHash } = await open(ana)
    const slow = pausedAfterRead(() => readSession(db, token, later(2 * DAY + 5)))

    expect((await readSession(slow, token, later(2 * DAY))).kind).toBe('live')
    expect(row(tokenHash)?.last_seen_at).toBe(later(2 * DAY + 5).toISOString())
    expect((await readSession(db, token, later(2 * DAY + 6))).kind).toBe('live')
  })

  it('either side of the limit: the one that came too late leaves what the other renewed', async () => {
    const { token, tokenHash } = await open(ana)
    const limit = PHONE_LIMIT
    const late = pausedAfterRead(() => readSession(db, token, later(limit - 1)))

    expect(await readSession(late, token, later(limit))).toEqual({ kind: 'unknown' })
    expect(row(tokenHash)).toBeDefined()
    expect((await readSession(db, token, later(limit + 1))).kind).toBe('live')
  })

  it('a renewal never brings back a session ended while it ran', async () => {
    const { token, tokenHash } = await open(ana)
    const slow = pausedAfterRead(() => endSession(db, tokenHash, 'everywhere', later(DAY)).run())

    await readSession(slow, token, later(DAY))
    expect(await readSession(db, token, later(DAY))).toEqual({ kind: 'ended', why: 'everywhere' })
    expect(row(tokenHash)?.last_seen_at).toBe(START.toISOString())
  })
})

describe('ending sessions', () => {
  it('endSession ends one session once and keeps the first word', async () => {
    const { tokenHash } = await open(ana)
    const { tokenHash: other } = await open(ana)
    await endSession(db, tokenHash, 'signed-out', START).run()
    await endSession(db, tokenHash, 'everywhere', later(DAY)).run()

    expect(row(tokenHash)).toMatchObject({ ended_at: START.toISOString(), ended_why: 'signed-out' })
    expect(row(other)?.ended_at).toBeNull()
  })

  it('endAllSessions ends every session of the person and nobody else’s', async () => {
    const a1 = await open(ana)
    const a2 = await open(ana)
    const b1 = await open(ben)
    await endAllSessions(db, ana, 'everywhere', START).run()

    expect(row(a1.tokenHash)).toMatchObject({ user_id: ana, ended_why: 'everywhere' })
    expect(row(a2.tokenHash)).toMatchObject({ user_id: ana, ended_why: 'everywhere' })
    expect(row(b1.tokenHash)?.ended_at).toBeNull()
    expect(await liveSessionCount(db, ana, START)).toBe(0)
    expect(await liveSessionCount(db, ben, START)).toBe(1)
  })

  it('a removal ends the sessions first, then the sign-ins go, then the person', async () => {
    const signedOut = await open(ana)
    await endSession(db, signedOut.tokenHash, 'signed-out', START).run()
    const live = await open(ana)
    sqlite.exec("UPDATE sessions SET proved_at = 'a', proved_provider = 'google', proved_subject = 's-ana'")
    sqlite
      .prepare(
        "INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at) VALUES ('google', 's-ana', ?, 'h-ana', 1, '2027-01-01', '2027-01-01')",
      )
      .run(ana)

    await db.batch([
      endSessionsOfRemovedPerson(db, ana, 'removed', later(DAY)),
      db.prepare('DELETE FROM user_identities WHERE user_id = ?').bind(ana),
      db.prepare('DELETE FROM users WHERE id = ?').bind(ana),
    ])

    expect(row(live.tokenHash)).toMatchObject({
      user_id: null,
      ended_at: later(DAY).toISOString(),
      ended_why: 'removed',
    })
    expect(row(signedOut.tokenHash)).toMatchObject({ user_id: null, ended_why: 'signed-out' })
    for (const { tokenHash } of [live, signedOut]) {
      expect(row(tokenHash)).toMatchObject({ proved_at: null, proved_provider: null, proved_subject: null })
    }
    expect(await readSession(db, live.token, later(DAY))).toEqual({ kind: 'ended', why: 'removed' })
  })

  it('without ending the sessions first, the database refuses the removal and nothing changes', async () => {
    const live = await open(ana)

    await expect(
      db.batch([
        db.prepare('DELETE FROM user_identities WHERE user_id = ?').bind(ana),
        db.prepare('DELETE FROM users WHERE id = ?').bind(ana),
      ]),
    ).rejects.toThrow(/FOREIGN KEY/)
    expect(row(live.tokenHash)).toMatchObject({ user_id: ana, ended_at: null })
  })
})

describe('liveSessionCount', () => {
  it('counts sessions that are neither ended nor run out', async () => {
    await open(ana)
    await open(ana, new Date(START.getTime() - PHONE_LIMIT))
    await open(ana, new Date(START.getTime() - SESSION_LIFETIME_MS))
    const ended = await open(ana)
    await endSession(db, ended.tokenHash, 'signed-out', START).run()

    expect(await liveSessionCount(db, ana, START)).toBe(1)
  })

  it('counts a computer’s session for exactly as long as it can be used', async () => {
    await open(ana, START, 'computer')
    await open(ana, START, 'web')
    const { token } = await open(ben, START, 'computer')

    for (const [ms, live] of [
      [7 * DAY, 1],
      [7 * DAY + HOUR - 1, 1],
      [7 * DAY + HOUR, 0],
    ] as const) {
      expect(await liveSessionCount(db, ben, later(ms)), String(ms)).toBe(live)
      expect(await liveSessionCount(db, ana, later(ms)), String(ms)).toBe(live + 1)
    }
    expect((await readSession(db, token, later(7 * DAY + HOUR))).kind).toBe('unknown')
  })
})
