// @vitest-environment node
// The daily clean-up over the real migrations. Sessions, proofs and endings are made by the code that makes them.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { mintCaptureKey, secretMatches } from '#src/domain/capture/index.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { createD1CaptureRepository } from './adapters/d1CaptureRepository'
import { createD1PushRepository } from './adapters/d1PushRepository'
import { PROOF_LIFETIME_MS, requireProof, stampProof } from './auth/proof'
import {
  SESSION_LIFETIME_MS,
  createSession,
  endAllSessions,
  endSession,
  endSessionsOfRemovedPerson,
  readSession,
  type Surface,
} from './auth/sessions'
import { claimFlow, completeFlow, newFlow, takeHandover } from './auth/signInFlows'
import { clearEndedSignIns } from './endedSignIns'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** Written out, not taken from the code: the privacy policy is to name it. */
const KEEP = 30 * DAY
const LIMIT: Record<Surface, number> = { web: 61 * DAY, ios: 61 * DAY, computer: 7 * DAY + HOUR }
const START = new Date('2027-03-01T09:00:00.000Z')
const later = (ms: number) => new Date(START.getTime() + ms)

let sqlite: DatabaseSync
let db: D1Database
let ana: number
let ben: number

type Row = Record<string, string | number | null>
const all = (table: string) => sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all() as Row[]
const ids = () => all('push_subscriptions').map((row) => row.id)
const hashes = () => all('sessions').map((row) => row.token_hash)
const session = (hash: string) => sqlite.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash) as Row
/** Every table's rows, to show that a run changed nothing at all. */
const everything = () => {
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
  return Object.fromEntries(tables.map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]))
}

function addPerson(name: string): number {
  const { id } = sqlite
    .prepare("INSERT INTO users (email, created_at) VALUES (?, '2027-01-01 00:00:00') RETURNING id")
    .get(`${name}@example.com`) as { id: number }
  sqlite
    .prepare(
      "INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at) VALUES ('google', ?, ?, ?, 1, '2027-01-01', '2027-01-01')",
    )
    .run(`subject-${name}`, id, `handle-${name}`)
  return id
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
  ana = addPerson('ana')
  ben = addPerson('ben')
})

const open = (
  userId = ana,
  surface: Surface = 'web',
  at = START,
) => createSession(db, { userId, provider: 'google', surface }, at)

async function addDevice(
  id: string,
  sessionHash: string | null,
  over: { owner?: string; createdAt?: Date; lastSentAt?: Date } = {},
): Promise<void> {
  const push = createD1PushRepository({ DB: db })
  const owner = over.owner ?? `u${ana}`
  const createdAt = (over.createdAt ?? START).toISOString()
  const device = { id, owner, endpoint: `https://push.example/${id}`, p256dh: 'k', auth: 'a', label: id }
  expect(await push.saveSubscription({ ...device, createdAt, sessionHash })).toBe(id)
  if (over.lastSentAt) await push.recordSend(owner, id, 201, over.lastSentAt.toISOString())
}

const sweep = (
  at: Date,
  maxRows?: number,
) => clearEndedSignIns(db, at, maxRows)

describe('a session', () => {
  it.each(['web', 'ios', 'computer'] as const)('on %s that ran out is kept until its year is up', async (surface) => {
    const { token, tokenHash } = await open(ana, surface)
    const before = session(tokenHash)
    await sweep(later(LIMIT[surface]))
    await sweep(later(SESSION_LIFETIME_MS - 1))
    expect(session(tokenHash)).toEqual(before)

    await sweep(later(SESSION_LIFETIME_MS))
    expect(hashes()).toEqual([])
    expect(await readSession(db, token, later(SESSION_LIFETIME_MS))).toEqual({ kind: 'unknown' })
  })

  it('that ran out can still be ended, so the phone that comes back drops its copy', async () => {
    const { token } = await open()
    await sweep(later(200 * DAY))
    await endAllSessions(db, ana, 'everywhere', later(200 * DAY)).run()
    await sweep(later(300 * DAY))
    expect(await readSession(db, token, later(300 * DAY))).toEqual({ kind: 'ended', why: 'everywhere' })
  })

  it('used a second before the run stays live, whatever was about to run out', async () => {
    for (const surface of ['web', 'computer'] as const) {
      const { token, tokenHash } = await open(ana, surface)
      const used = later(LIMIT[surface] - 1000)
      expect((await readSession(db, token, used)).kind, surface).toBe('live')
      const before = session(tokenHash)
      await sweep(new Date(used.getTime() + 1000))
      expect(session(tokenHash), surface).toEqual(before)
      expect((await readSession(db, token, new Date(used.getTime() + 2000))).kind, surface).toBe('live')
    }
  })

  it('goes alone: the person’s other devices and other people stay signed in', async () => {
    const old = await open(ana, 'web')
    const phone = await open(ana, 'ios', later(330 * DAY))
    const computer = await open(ana, 'computer', later(364 * DAY))
    const bens = await open(ben, 'web', later(350 * DAY))
    await sweep(later(SESSION_LIFETIME_MS))

    expect(hashes()).not.toContain(old.tokenHash)
    expect(hashes()).toHaveLength(3)
    for (const { token } of [phone, computer, bens])
      expect((await readSession(db, token, later(SESSION_LIFETIME_MS))).kind).toBe('live')
  })

  it('of a removed person answers its word for the rest of its year, and then goes', async () => {
    const { token, tokenHash } = await open()
    await endSessionsOfRemovedPerson(db, ana, 'removed', later(10 * DAY)).run()
    await sweep(later(SESSION_LIFETIME_MS - 1))
    expect(await readSession(db, token, later(SESSION_LIFETIME_MS - 1))).toEqual({ kind: 'ended', why: 'removed' })
    await sweep(later(SESSION_LIFETIME_MS))
    expect(session(tokenHash)).toBeUndefined()
  })

  it('with a date nobody can read is left, and one SQLite wrote is read as UTC', async () => {
    const odd = await open()
    const written = await open()
    const set = sqlite.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
    set.run('soon', odd.tokenHash)
    set.run('2027-03-02 09:00:00', written.tokenHash)
    await sweep(later(DAY - 1))
    expect(hashes()).toHaveLength(2)
    await sweep(later(DAY))
    expect(hashes()).toEqual([odd.tokenHash])
  })
})

describe('a device’s push subscription', () => {
  it.each(['web', 'ios', 'computer'] as const)(
    'goes 30 days after its session on %s ran out, and not a moment sooner',
    async (surface) => {
      const { tokenHash } = await open(ana, surface)
      await addDevice('one', tokenHash)
      await sweep(later(LIMIT[surface] + KEEP - 1))
      expect(ids()).toEqual(['one'])
      await sweep(later(LIMIT[surface] + KEEP))
      expect(ids()).toEqual([])
      expect(hashes()).toEqual([tokenHash])
    },
  )

  it('goes 30 days after its session was ended on purpose', async () => {
    const { tokenHash } = await open()
    await addDevice('one', tokenHash)
    await endSession(db, tokenHash, 'signed-out', later(5 * DAY)).run()
    await sweep(later(5 * DAY + KEEP - 1))
    expect(ids()).toEqual(['one'])
    await sweep(later(5 * DAY + KEEP))
    expect(ids()).toEqual([])
  })

  it('counts from when the session ran out, not from when it was ended after that', async () => {
    const { tokenHash } = await open(ana, 'computer')
    await addDevice('one', tokenHash)
    await endSession(db, tokenHash, 'everywhere', later(LIMIT.computer + 20 * DAY)).run()
    await sweep(later(LIMIT.computer + KEEP))
    expect(ids()).toEqual([])
  })

  it('whose session was used to the end of its year has 30 days from there, and its session waits for it', async () => {
    const { token, tokenHash } = await open()
    await addDevice('one', tokenHash)
    for (let day = 30; day < 365; day += 30) await readSession(db, token, later(day * DAY))
    await sweep(later(SESSION_LIFETIME_MS + KEEP - 1))
    expect([ids(), hashes()]).toEqual([['one'], [tokenHash]])
    await sweep(later(SESSION_LIFETIME_MS + KEEP))
    expect([ids(), hashes()]).toEqual([[], []])
  })

  it('saved in no session is never touched, however old', async () => {
    await addDevice('access', null, { owner: 'owner@example.com', lastSentAt: later(DAY) })
    const before = everything()
    await sweep(later(3000 * DAY))
    expect(everything()).toEqual(before)
  })

  it('in a live session is never touched, however long ago it was saved or sent anything', async () => {
    const { token, tokenHash } = await open()
    await addDevice('quiet', tokenHash)
    for (let day = 30; day <= 330; day += 30) await readSession(db, token, later(day * DAY))
    await sweep(later(340 * DAY))
    expect(ids()).toEqual(['quiet'])
  })

  it('whose session has no row is kept for 30 days from its last sign of life', async () => {
    await addDevice('sent', 'gone', { lastSentAt: later(40 * DAY) })
    await addDevice('never-sent', 'gone', { createdAt: later(20 * DAY) })
    await sweep(later(20 * DAY + KEEP - 1))
    expect(ids()).toEqual(['never-sent', 'sent'])
    await sweep(later(20 * DAY + KEEP))
    expect(ids()).toEqual(['sent'])
    await sweep(later(40 * DAY + KEEP))
    expect(ids()).toEqual([])
  })
})

describe('a proof', () => {
  const google = { provider: 'google', subject: 'subject-ana' }

  it('is cleared once it no longer counts, on a live session, which goes on as it was', async () => {
    const { token, tokenHash } = await open()
    const unproved = session(tokenHash)
    expect(await stampProof(db, tokenHash, google, START)).toBe(true)
    const proved = session(tokenHash)
    await sweep(later(PROOF_LIFETIME_MS - 1))
    expect(session(tokenHash)).toEqual(proved)
    await expect(requireProof(db, tokenHash, later(PROOF_LIFETIME_MS - 1))).resolves.toBeUndefined()

    await expect(requireProof(db, tokenHash, later(PROOF_LIFETIME_MS))).rejects.toThrow()
    await sweep(later(PROOF_LIFETIME_MS))
    expect(session(tokenHash)).toEqual(unproved)
    expect((await readSession(db, token, later(PROOF_LIFETIME_MS))).kind).toBe('live')
  })

  it('is cleared on a session that has ended or run out as well', async () => {
    const ended = await open()
    const ranOut = await open(ana, 'computer')
    for (const { tokenHash } of [ended, ranOut]) await stampProof(db, tokenHash, google, START)
    await endSession(db, ended.tokenHash, 'signed-out', later(1000)).run()
    await sweep(later(50 * DAY))
    expect(all('sessions')).toHaveLength(2)
    expect(JSON.stringify(all('sessions'))).not.toContain('subject-ana')
    expect(session(ended.tokenHash)).toMatchObject({ ended_why: 'signed-out', proved_at: null, proved_provider: null })
  })
})

describe('a revoked capture key', () => {
  const keys = () => createD1CaptureRepository({ DB: db })
  const key = (id: string) => sqlite.prepare('SELECT * FROM capture_keys WHERE key_id = ?').get(id) as Row

  async function addKey(
    owner: string,
    {
      label = 'Her phone',
      revokedAt = START,
      usedAt = later(-HOUR),
    }: { label?: string; revokedAt?: Date | null; usedAt?: Date | null } = {},
  ): Promise<{ keyId: string; secret: string }> {
    const minted = await mintCaptureKey()
    const createdAt = later(-10 * DAY).toISOString()
    await keys().createKey({ keyId: minted.keyId, owner, label, secretHash: minted.secretHash, createdAt })
    if (usedAt) await keys().touchKey(minted.keyId, usedAt.toISOString())
    if (revokedAt) await keys().revokeKey(owner, minted.keyId, revokedAt.toISOString())
    return minted
  }

  it('is emptied 30 days after it was revoked, and keeps its owner and its dates', async () => {
    const { keyId, secret } = await addKey(`u${ana}`)
    const before = key(keyId)
    await sweep(later(KEEP - 1))
    expect(key(keyId)).toEqual(before)

    expect(await sweep(later(KEEP))).toContain('1 revoked key(s) emptied')
    expect(key(keyId)).toEqual({ ...before, label: '', secret_hash: '0'.repeat(64), last_used_at: null })
    const found = await keys().findKey(keyId)
    expect(found?.revokedAt).toBe(START.toISOString())
    expect(await secretMatches(found?.secretHash ?? '', secret)).toBe(false)
    expect(await sweep(later(KEEP + DAY))).toContain('0 revoked key(s) emptied')
  })

  it('is emptied of whatever one thing it still holds', async () => {
    const empty = { label: '', secret_hash: '0'.repeat(64), last_used_at: null }
    const left = [{ label: 'Phone' }, { secret_hash: 'ab'.repeat(32) }, { last_used_at: START.toISOString() }]
    for (const one of left) {
      const { keyId } = await addKey(`u${ana}`)
      const row = { ...empty, ...one }
      sqlite
        .prepare('UPDATE capture_keys SET label = ?, secret_hash = ?, last_used_at = ? WHERE key_id = ?')
        .run(row.label, row.secret_hash, row.last_used_at, keyId)
    }
    expect(await sweep(later(KEEP))).toContain('3 revoked key(s) emptied')
    for (const row of all('capture_keys')) expect(row).toMatchObject(empty)
  })

  it('leaves the one made in its place, anyone’s live key and a key revoked since, as they were', async () => {
    const old = await addKey(`u${ana}`)
    const fresh = await addKey(`u${ana}`, { label: 'New phone', revokedAt: null })
    const bens = await addKey(`u${ben}`, { label: 'Tablet', revokedAt: null, usedAt: null })
    const since = await addKey(`u${ben}`, { label: 'Lost', revokedAt: later(DAY) })
    const kept = [fresh, bens, since].map(({ keyId }) => key(keyId))
    await sweep(later(KEEP))
    expect(key(old.keyId).label).toBe('')
    expect([fresh, bens, since].map(({ keyId }) => key(keyId))).toEqual(kept)
    expect((await keys().listKeys(`u${ana}`)).map(({ label }) => label)).toEqual(['New phone'])
  })

  it('is left alone at the old address until its owner has a sign-in of the app’s own', async () => {
    const owner = 'carried@example.com'
    const { id } = sqlite
      .prepare("INSERT INTO users (legacy_owner, email, created_at) VALUES (?, ?, '2027-01-01') RETURNING id")
      .get(owner, owner) as { id: number }
    const { keyId } = await addKey(owner)
    // Approved by address after the people were carried over, so no person has this owner.
    await addKey('approved@example.com')
    // The number of a carried-over person is not their owner.
    await addKey(`u${id}`)
    const before = everything()
    await sweep(later(3000 * DAY))
    expect(everything()).toEqual(before)

    sqlite
      .prepare(
        "INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at) VALUES ('apple', 'subject-carried', ?, 'handle-carried', 1, '2027-01-01', '2027-01-01')",
      )
      .run(id)
    expect(await sweep(later(3000 * DAY))).toContain('1 revoked key(s) emptied')
    expect(key(keyId).label).toBe('')
  })
})

/** A trip of Ana's to confirm who she is, started at `at`. Answers the state it was sent with. */
async function startTrip(at: Date): Promise<string> {
  const from = { mode: 'prove' as const, userId: ana, sessionHash: 'the-session-that-started-it' }
  const trip = await newFlow(db, { provider: 'google', surface: 'web', challenge: 'c', from }, at)
  // It is stored only right after a statement that changed a row: the count of starts, in a route.
  await db.batch([db.prepare('UPDATE users SET email = email WHERE id = ?').bind(ana), trip.insert])
  return trip.state
}

describe('a sign-in nobody finished', () => {
  const MINUTE = 60 * 1000

  it('goes when its 10 minutes are up, and can be finished to the last millisecond', async () => {
    const state = await startTrip(START)
    const before = all('sign_in_flows')
    expect(before).toHaveLength(1)
    await sweep(later(10 * MINUTE - 1))
    expect(all('sign_in_flows')).toEqual(before)

    await sweep(later(10 * MINUTE))
    expect(all('sign_in_flows')).toEqual([])
    expect(await claimFlow(db, 'google', state, later(10 * MINUTE))).toBeNull()
  })

  it('that came back with who somebody is goes 2 minutes after, and can be finished until then', async () => {
    const back = async (at: Date) => {
      const claimed = await claimFlow(db, 'google', await startTrip(at), later(5 * MINUTE))
      return completeFlow(db, claimed?.stateHash ?? '', { provedSubject: 'subject-ana' }, later(5 * MINUTE))
    }
    const handover = await back(START)
    await sweep(later(7 * MINUTE - 1))
    expect(await takeHandover(db, handover)).toMatchObject({ provedSubject: 'subject-ana' })

    await back(START)
    expect(JSON.stringify(all('sign_in_flows'))).toContain('subject-ana')
    await sweep(later(7 * MINUTE))
    expect(all('sign_in_flows')).toEqual([])
  })
})

describe('a run', () => {
  /** Three of each kind: sessions past their year, devices and old proofs on computers long signed out, revoked keys and unfinished sign-ins. */
  async function backlog() {
    for (let i = 0; i < 3; i++) await open(i === 0 ? ben : ana, 'web', later(i * HOUR))
    const addKey = sqlite.prepare(
      'INSERT INTO capture_keys (key_id, owner, label, secret_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    for (let i = 0; i < 3; i++)
      addKey.run(
        `k${i}`,
        `u${i === 0 ? ben : ana}`,
        'Phone',
        `h${i}`,
        START.toISOString(),
        later(i * DAY).toISOString(),
      )
    for (let i = 0; i < 3; i++) {
      const at = later((300 + i) * DAY)
      const { tokenHash } = await open(ana, 'computer', at)
      await addDevice(`d${i}`, tokenHash)
      expect(await stampProof(db, tokenHash, { provider: 'google', subject: 'subject-ana' }, at)).toBe(true)
    }
    for (let i = 0; i < 3; i++) await startTrip(later(i * DAY))
    const addNote = sqlite.prepare('INSERT INTO free_month_notes (account_hash, began_at, delete_at) VALUES (?, ?, ?)')
    for (let i = 0; i < 3; i++) addNote.run(`hash-${i}`, START.toISOString(), later(i * DAY).toISOString())
    // Its year is not up at the end of the run.
    addNote.run('hash-kept', START.toISOString(), later(SESSION_LIFETIME_MS + DAY + 1).toISOString())
  }
  const END = later(SESSION_LIFETIME_MS + DAY)
  const notes = () => all('free_month_notes').map((row) => (row as { account_hash: string }).account_hash)

  it('says how much it did and names nobody', async () => {
    await backlog()
    expect(await sweep(END)).toBe(
      'ended sign-ins: 3 push subscription(s) deleted, 3 session(s) deleted, 3 proof(s) cleared, 3 revoked key(s) emptied, 3 unfinished sign-in(s) deleted, 3 free month note(s) deleted',
    )
    expect(await sweep(END)).toBe(
      'ended sign-ins: 0 push subscription(s) deleted, 0 session(s) deleted, 0 proof(s) cleared, 0 revoked key(s) emptied, 0 unfinished sign-in(s) deleted, 0 free month note(s) deleted',
    )
    expect(notes()).toEqual(['hash-kept'])
  })

  it('changes at most so many rows of each kind, says so, and the next ones finish', async () => {
    await backlog()
    expect(await sweep(END, 2)).toMatch(
      /2 push.*2 session.*2 proof.*2 revoked.*2 unfinished.*2 free month.*; more may be waiting for the next run$/,
    )
    expect([ids().length, hashes().length, notes().length]).toEqual([1, 4, 2])
    expect(await sweep(END, 2)).toMatch(
      /1 push.*1 session.*1 proof.*1 revoked.*1 unfinished.*1 free month note\(s\) deleted$/,
    )
    expect([ids().length, hashes().length, notes()]).toEqual([0, 3, ['hash-kept']])
  })

  /** Rows 1 to `n` of each kind, all of them due at `END`. */
  const FILL = [
    `INSERT INTO push_subscriptions (id, owner, endpoint, p256dh, auth, label, created_at, session_hash)
     SELECT 'd' || n, 'u1', 'e' || n, 'k', 'a', 'Phone', '2027-03-01', 'gone' FROM rows`,
    `INSERT INTO sessions (token_hash, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at)
     SELECT 's' || n, 'google', 'web', '2027-03-01', '2027-03-01', '2027-05-01', '2028-02-01' FROM rows`,
    `INSERT INTO sessions (token_hash, provider, surface, created_at, last_seen_at, idle_expires_at, expires_at, proved_at)
     SELECT 'p' || n, 'google', 'web', '2028-02-01', '2028-02-01', '2029-01-01', '2029-01-01', '2028-02-01' FROM rows`,
    `INSERT INTO capture_keys (key_id, owner, label, secret_hash, created_at, revoked_at)
     SELECT 'k' || n, (SELECT 'u' || min(user_id) FROM user_identities), 'Phone', 'h', '2027-03-01', '2027-03-01' FROM rows`,
    `INSERT INTO sign_in_flows (state_hash, mode, provider, surface, phase, nonce, challenge, created_at, expires_at)
     SELECT 'f' || n, 'prove', 'google', 'web', 'returned', 'n', 'c', '2027-03-01', '2027-03-01' FROM rows`,
    `INSERT INTO free_month_notes (account_hash, began_at, delete_at)
     SELECT 'h' || n, '2026-03-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z' FROM rows`,
  ]

  it('changes 5,000 rows of each kind at most', async () => {
    const fill = (n: number) => {
      for (const sql of FILL)
        sqlite.exec(`WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < ${n}) ${sql}`)
    }
    const counts = (n: number) => FILL.map(() => String(n))
    fill(4_999)
    const under = await sweep(END)
    expect(under.match(/\d+/g)).toEqual(counts(4_999))
    expect(under).not.toContain('waiting')

    sqlite.exec('DELETE FROM sessions; DELETE FROM capture_keys')
    fill(5_001)
    const over = await sweep(END)
    expect(over.match(/\d+/g)).toEqual(counts(5_000))
    expect(over).toContain('waiting')
    expect((await sweep(END)).match(/\d+/g)).toEqual(counts(1))
  })

  it('beside another at the same moment does the work once', async () => {
    await backlog()
    const lines = await Promise.all([sweep(END), sweep(END)])
    expect(lines.map((line) => /(\d+) session/.exec(line)?.[1]).sort()).toEqual(['0', '3'])
    expect([ids().length, hashes().length]).toEqual([0, 3])
  })

  it.each([
    ['the subscriptions', 'DELETE ON push_subscriptions'],
    ['the sessions', 'DELETE ON sessions'],
    ['the proofs', 'UPDATE ON sessions'],
    ['the keys', 'UPDATE ON capture_keys'],
    ['the unfinished sign-ins', 'DELETE ON sign_in_flows'],
    ['the free month notes', 'DELETE ON free_month_notes'],
  ])('cut off at %s changes nothing and fails, and the next does it all', async (_what, event) => {
    await backlog()
    const before = everything()
    sqlite.exec(`CREATE TRIGGER cut AFTER ${event} BEGIN SELECT RAISE(ABORT, 'cut off'); END`)
    await expect(sweep(END)).rejects.toThrow('cut off')
    expect(everything()).toEqual(before)

    sqlite.exec('DROP TRIGGER cut')
    expect(await sweep(END)).toMatch(/3 push.*3 session.*3 proof.*3 revoked.*3 unfinished.*3 free month/)
  })

  it('that fails to read a table fails, and deletes nothing it could not check', async () => {
    await addDevice('one', (await open()).tokenHash)
    sqlite.exec('ALTER TABLE sessions RENAME TO sessions_elsewhere')
    await expect(sweep(later(3000 * DAY))).rejects.toThrow(/no such table/)
    expect(ids()).toEqual(['one'])
  })

  it('on a database nobody has used the app’s own sign-in in changes nothing', async () => {
    const before = everything()
    await sweep(later(3000 * DAY))
    expect(everything()).toEqual(before)
  })
})
