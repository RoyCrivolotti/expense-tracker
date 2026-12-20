// @vitest-environment node
/**
 * The proof that it is really the person, on their session row: who can make one, how long it counts, where, and that
 * it allows one change. Over the real migrations, with sessions and sign-ins written by the test.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { guardSql, isGuardFailure } from '#functions/_shared/batchGuard.ts'
import { HttpError } from '#functions/_shared/http.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { PROOF_LIFETIME_MS, changeWithProof, firstSignIn, requireProof, stampProof } from './proof'
import { createSession, endAllSessions, endSession, endSessionsOfRemovedPerson } from './sessions'

const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))
const MINUTE = 60_000
const later = (ms: number) => new Date(NOW.getTime() + ms)

let sqlite: DatabaseSync
let db: D1Database

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite, newStats())
})

function person(email = 'person@example.com'): number {
  return Number(
    sqlite.prepare("INSERT INTO users (email, created_at) VALUES (?, '2027-01-01') RETURNING id").get(email)?.id,
  )
}

function attach(
  userId: number,
  signIn: { provider: string; subject: string; first: boolean; addedAt?: string },
): void {
  const at = signIn.addedAt ?? NOW.toISOString()
  sqlite
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(signIn.provider, signIn.subject, userId, crypto.randomUUID(), signIn.first ? 1 : 0, at, at)
}

const FIRST = { provider: 'google', subject: 'g-first' }
const SECOND = { provider: 'apple', subject: 'a-second' }

/** A person whose first sign-in is FIRST, with SECOND added later, and a live session of theirs. */
async function someone(): Promise<{ userId: number; session: string }> {
  const userId = person()
  attach(userId, { ...FIRST, first: true })
  attach(userId, { ...SECOND, first: false })
  return { userId, session: await sessionOf(userId) }
}

async function sessionOf(userId: number): Promise<string> {
  return (await createSession(db, { userId, provider: 'google', surface: 'web' }, NOW)).tokenHash
}

const proofOf = (session: string) => ({
  ...sqlite
    .prepare('SELECT proved_at, proved_provider, proved_subject FROM sessions WHERE token_hash = ?')
    .get(session),
})
const NO_PROOF = { proved_at: null, proved_provider: null, proved_subject: null }

const refusesWithoutProof = async (attempt: Promise<unknown>) => {
  const error = await attempt.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(HttpError)
  // Never a 401 or 403: the page reads either as "refused, drop your saved copies".
  expect(error).toMatchObject({ status: 409, code: 'proof_required' })
}

/** A change the proof guards, which leaves a trace that can be counted. */
const change = (name: string) => db.prepare('INSERT INTO settings (owner) VALUES (?)').bind(name)
const changes = () =>
  sqlite
    .prepare("SELECT owner FROM settings WHERE owner NOT LIKE '%@%' ORDER BY owner")
    .all()
    .map((row) => row.owner)

describe('firstSignIn', () => {
  it('is the one marked first, whatever the dates say and in whichever format they are written', async () => {
    for (const [i, [first, second]] of [
      ['2027-01-04T09:00:00.000Z', '2026-01-01T00:00:00.000Z'],
      ['2027-01-04T09:00:00.000Z', '2027-01-04 10:00:00'],
      ['2027-01-04 10:00:00', '2027-01-04T09:00:00.000Z'],
      ['2025-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
    ].entries()) {
      const userId = person(`person${i}@example.com`)
      attach(userId, { provider: 'google', subject: `first-${i}`, first: true, addedAt: first as string })
      attach(userId, { provider: 'apple', subject: `second-${i}`, first: false, addedAt: second as string })
      expect(await firstSignIn(db, userId)).toEqual({ provider: 'google', subject: `first-${i}` })
    }
  })

  it('is null for someone with none marked, and nothing is promoted', async () => {
    const userId = person()
    attach(userId, { ...SECOND, first: false })
    expect(await firstSignIn(db, userId)).toBeNull()
    expect(await firstSignIn(db, userId + 1)).toBeNull()
  })
})

describe('stampProof', () => {
  it('writes when, and with which sign-in, on that session alone', async () => {
    const { userId, session } = await someone()
    const elsewhere = await sessionOf(userId)
    expect(await stampProof(db, session, FIRST, NOW)).toBe(true)
    expect(proofOf(session)).toEqual({
      proved_at: NOW.toISOString(),
      proved_provider: 'google',
      proved_subject: 'g-first',
    })
    expect(proofOf(elsewhere)).toEqual(NO_PROOF)
  })

  it('refuses a sign-in that is attached but not first, one that is nobody’s, and someone else’s first', async () => {
    const { session } = await someone()
    attach(person('other@example.com'), { provider: 'google', subject: 'g-other', first: true })
    for (const signIn of [
      SECOND,
      { provider: 'google', subject: 'g-unknown' },
      { provider: 'google', subject: 'g-other' },
      { provider: 'apple', subject: FIRST.subject },
    ]) {
      expect(await stampProof(db, session, signIn, NOW)).toBe(false)
    }
    expect(proofOf(session)).toEqual(NO_PROOF)
  })

  it('refuses an ended session, one whose person is gone, and one nobody has', async () => {
    const { userId, session } = await someone()
    await endSession(db, session, 'signed-out', NOW).run()
    expect(await stampProof(db, session, FIRST, NOW)).toBe(false)
    const orphan = await sessionOf(userId)
    await endSessionsOfRemovedPerson(db, userId, 'removed', NOW).run()
    expect(await stampProof(db, orphan, FIRST, NOW)).toBe(false)
    expect(await stampProof(db, 'no-such-session', FIRST, NOW)).toBe(false)
    expect([proofOf(session), proofOf(orphan)]).toEqual([NO_PROOF, NO_PROOF])
  })

  it('takes a session until the moment it runs out, and refuses it from then on, though its row is there', async () => {
    const { session } = await someone()
    const limit = 61 * 24 * 60 * MINUTE
    expect(await stampProof(db, session, FIRST, later(limit))).toBe(false)
    expect(proofOf(session)).toEqual(NO_PROOF)
    expect(await stampProof(db, session, FIRST, later(limit - 1))).toBe(true)
  })
})

describe('requireProof', () => {
  it('passes for under ten minutes: refused at ten, and at eleven', async () => {
    const { session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    expect(PROOF_LIFETIME_MS).toBe(10 * MINUTE)
    await requireProof(db, session, NOW)
    await requireProof(db, session, later(10 * MINUTE - 1))
    await refusesWithoutProof(requireProof(db, session, later(10 * MINUTE)))
    await refusesWithoutProof(requireProof(db, session, later(11 * MINUTE)))
  })

  it('refuses a session without one, and another session of the same person', async () => {
    const { userId, session } = await someone()
    const elsewhere = await sessionOf(userId)
    await refusesWithoutProof(requireProof(db, session, NOW))
    await stampProof(db, session, FIRST, NOW)
    await refusesWithoutProof(requireProof(db, elsewhere, NOW))
  })

  it('refuses once the session has ended, in either way it ends', async () => {
    const { userId, session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    await endAllSessions(db, userId, 'everywhere', NOW).run()
    await refusesWithoutProof(requireProof(db, session, NOW))

    const orphan = await sessionOf(userId)
    await stampProof(db, orphan, FIRST, NOW)
    sqlite.prepare('UPDATE sessions SET user_id = NULL WHERE token_hash = ?').run(orphan)
    await refusesWithoutProof(requireProof(db, orphan, NOW))
  })

  it('refuses once the sign-in it was made with is no longer the person’s first', async () => {
    const { session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    sqlite.prepare('UPDATE user_identities SET is_first = 0 WHERE subject = ?').run(FIRST.subject)
    await refusesWithoutProof(requireProof(db, session, NOW))
    sqlite.prepare('DELETE FROM user_identities WHERE subject = ?').run(FIRST.subject)
    await refusesWithoutProof(requireProof(db, session, NOW))
  })

  it('only looks: the proof is still there for the change', async () => {
    const { session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    await requireProof(db, session, NOW)
    await requireProof(db, session, NOW)
  })
})

describe('changeWithProof', () => {
  it('makes the change and clears the proof, so a second change is refused and writes nothing', async () => {
    const { session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    const results = await changeWithProof(db, session, NOW, [change('one'), db.prepare("SELECT 'seen' AS word")])
    expect(results).toHaveLength(2)
    expect(results[1]?.results).toEqual([{ word: 'seen' }])
    expect(changes()).toEqual(['one'])
    expect(proofOf(session)).toEqual(NO_PROOF)
    await refusesWithoutProof(changeWithProof(db, session, NOW, [change('two')]))
    expect(changes()).toEqual(['one'])
  })

  it('lets exactly one of two changes racing on one proof through', async () => {
    const { session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    const raced = await Promise.allSettled([
      changeWithProof(db, session, NOW, [change('a')]),
      changeWithProof(db, session, NOW, [change('b')]),
    ])
    expect(raced.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
    const lost = raced.find((one) => one.status === 'rejected')
    expect(lost?.reason).toMatchObject({ status: 409, code: 'proof_required' })
    expect(changes()).toHaveLength(1)
  })

  it('checks again at the moment it acts: a proof that ran out, or a session that ended, since it was looked at', async () => {
    const { userId, session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    await requireProof(db, session, NOW)
    await refusesWithoutProof(changeWithProof(db, session, later(10 * MINUTE), [change('late')]))
    await endAllSessions(db, userId, 'everywhere', NOW).run()
    await refusesWithoutProof(changeWithProof(db, session, NOW, [change('ended')]))
    expect(changes()).toEqual([])
  })

  it('does not act for another session of the same person', async () => {
    const { userId, session } = await someone()
    const elsewhere = await sessionOf(userId)
    await stampProof(db, session, FIRST, NOW)
    await refusesWithoutProof(changeWithProof(db, elsewhere, NOW, [change('elsewhere')]))
    expect(changes()).toEqual([])
    await requireProof(db, session, NOW)
  })

  it('keeps the proof when the change itself fails, and passes that failure on', async () => {
    const { session } = await someone()
    await stampProof(db, session, FIRST, NOW)
    const broken = changeWithProof(db, session, NOW, [change('x'), change('x')])
    await expect(broken).rejects.toThrow(/UNIQUE/)
    const guarded = changeWithProof(db, session, NOW, [change('x'), db.prepare(guardSql('1 = 0'))])
    const error = await guarded.catch((e: unknown) => e)
    expect(isGuardFailure(error)).toBe(true)
    expect(changes()).toEqual([])
    await requireProof(db, session, NOW)
  })
})
