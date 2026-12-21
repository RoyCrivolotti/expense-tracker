// @vitest-environment node
/**
 * Removing a person, over the real migrations. The breaking cases come first: each is a way this could delete the wrong
 * thing, or half of the right one, and fails when the line that stops it is taken out. The database holds several people
 * with something in every table (`testing/peopleKit.ts`), so whatever is removed has neighbours to be mistaken for.
 */
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { guardSql } from '../batchGuard'
import type { Env } from '../env'
import { everything, rowsNamed, seedPerson, seedSubscription } from '../testing/peopleKit'
import { photoBucket, seedLedgerOf, type PhotoBucket } from '../testing/peopleLedger'
import { TEST_NOTE_KEY } from '../testing/invokeAsSession'
import { KEPT, NAMES_NOBODY, NOTES, PLACED, REMOVED, SESSIONS } from '../testing/tablePlaces'
import { clearEndedSignIns } from '../endedSignIns'
import { clearWhatNobodyLeft } from '../leftBehind'
import { changeWithProof, stampProof } from './proof'
import { RemovalRefused } from './removalRefused'
import { removeAtOldAddress, removeUser, type RemovalWay, type RunBatch } from './removeUser'
import { readSession, createSession } from './sessions'

/** Two ledgers from before the app had its own sign-in, the operator's and another. */
const OPERATOR = { id: 2, legacyOwner: 'owner@example.com', free: 'founding' }
const ANA = { id: 3, legacyOwner: 'ana@example.com', email: 'ana@example.com', free: 'founding' }
/** Signed up through the app. One number is the start of the other, and they share an address. */
const BEN = { id: 7, email: 'shared@example.com' }
const CLEO = { id: 70, email: 'shared@example.com', free: 'family' }
/** Approved at the old address since, so no `users` row. */
const EVE = 'eve@example.com'

const ASKED: RemovalWay = { way: 'asked' }
const BY_OPERATOR: RemovalWay = { way: 'operator' }

let sqlite: DatabaseSync
let photos: PhotoBucket
let env: Env
let run: RunBatch

/** Everyone above but `without`, whose rows in the two allow-lists of the old address are kept, as a removal keeps them. */
function people(without?: number): { db: DatabaseSync; bucket: PhotoBucket } {
  const db = migratedDatabase()
  // What the migrations leave for their placeholder owner.
  db.exec('DELETE FROM settings; DELETE FROM users')
  const bucket = photoBucket()
  for (const [person, n] of [
    [OPERATOR, 2],
    [ANA, 3],
    [BEN, 4],
    [CLEO, 5],
  ] as const) {
    if (person.id !== without) seedPerson(db, bucket, person, n)
  }
  seedLedgerOf(db, bucket, EVE, 6)
  for (const email of [OPERATOR.legacyOwner, ANA.legacyOwner, EVE]) {
    db.prepare("INSERT INTO allowed_users (email, granted_at) VALUES (?, '2027-01-01')").run(email)
    db.prepare("INSERT INTO user_group_grants (email, group_id, granted_at) VALUES (?, 'expenses', '2027-01-01')").run(
      email,
    )
  }
  return { db, bucket }
}

beforeEach(() => {
  const world = people()
  sqlite = world.db
  photos = world.bucket
  env = { DB: sqliteD1(sqlite), RECEIPTS: photos.bucket, OWNER_EMAIL: ' Owner@Example.com' }
  run = (statements) => env.DB.batch(statements)
})

const state = () => ({ rows: everything(sqlite), photos: [...photos.keys].sort() })
const photosUnder = (owner: string) => [...photos.keys].filter((key) => key.startsWith(`${owner}/`))
const errorOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (e: unknown) => e,
  )

/** Refused for `why`, with nothing run and every row and photo as it was. */
async function refuses(
  userId: number,
  how: RemovalWay,
  why: string,
): Promise<RemovalRefused> {
  const before = state()
  const never = vi.fn(run)
  const error = await errorOf(removeUser(env, userId, how, never))
  expect(error).toBeInstanceOf(RemovalRefused)
  expect(error).toMatchObject({ why })
  expect(never).not.toHaveBeenCalled()
  expect(state()).toEqual(before)
  return error as RemovalRefused
}

/** `env` whose statements go through `look` first, which may throw or change the database under them. */
function watched(look: (sql: string) => void): Env {
  const db = env.DB
  const prepare = (sql: string) => {
    look(sql)
    return db.prepare(sql)
  }
  return { ...env, DB: { prepare, batch: db.batch.bind(db) } as unknown as D1Database }
}

describe('breaking cases: who may be removed is decided in here', () => {
  it('a ledger from the old address is refused to the person, whoever calls, and removed by the operator', async () => {
    await refuses(ANA.id, ASKED, 'carried-over')
    await refuses(OPERATOR.id, ASKED, 'carried-over')
    await removeUser(env, ANA.id, BY_OPERATOR, run)
    expect(photosUnder(ANA.legacyOwner)).toEqual([])
  })

  it('the operator’s own ledger is removed by nobody, whatever the caller lets pass', async () => {
    await refuses(OPERATOR.id, BY_OPERATOR, 'operator')
    await refuses(OPERATOR.id, { way: 'operator', evenIfRenewing: true, evenIfPhotosStay: true }, 'operator')
  })

  it.each([{}, { OWNER_EMAIL: '  ' }])(
    'with no operator set (%j), no ledger from the old address is removed',
    async (set) => {
      delete env.OWNER_EMAIL
      Object.assign(env, set)
      expect((await refuses(ANA.id, BY_OPERATOR, 'operator-unknown')).message).toContain('OWNER_EMAIL')
      await refuses(OPERATOR.id, BY_OPERATOR, 'operator-unknown')
      await removeUser(env, BEN.id, BY_OPERATOR, run)
      expect(photosUnder('u7')).toEqual([])
    },
  )

  it.each([1, 3, 4])('the operator is refused while Apple may still charge (status %i)', async (status) => {
    seedSubscription(sqlite, BEN.id, '9000000000000001', { status, expires: '2027-07-08T09:10:11.000Z' })
    seedSubscription(sqlite, CLEO.id, '9000000000000002')
    const { renewing } = await refuses(BEN.id, BY_OPERATOR, 'renewing')
    expect(renewing).toEqual([{ productId: 'test_monthly', renewsAt: '2027-07-08T09:10:11.000Z', status }])

    await removeUser(env, BEN.id, { way: 'operator', evenIfRenewing: true }, run)
    expect(rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' }).users).toBe(0)
  })

  it.each([
    ['cancelled', { autoRenew: 0 }],
    ['expired', { status: 2 }],
    ['refunded', { status: 5 }],
    ['a test purchase', { environment: 'Sandbox' }],
  ] as const)('a subscription that is %s does not stop the operator', async (_what, fields) => {
    seedSubscription(sqlite, BEN.id, '9000000000000001', fields)
    await removeUser(env, BEN.id, BY_OPERATOR, run)
    expect(rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' }).users).toBe(0)
  })

  it('someone who asks is removed while they still pay, and with the free mark', async () => {
    seedSubscription(sqlite, BEN.id, '9000000000000001')
    await removeUser(env, BEN.id, ASKED, run)
    await removeUser(env, CLEO.id, ASKED, run)
    expect(sqlite.prepare('SELECT id FROM users ORDER BY id').all()).toEqual([{ id: OPERATOR.id }, { id: ANA.id }])
  })

  it('the free mark does not stop the operator', async () => {
    await removeUser(env, CLEO.id, BY_OPERATOR, run)
    expect(photosUnder('u70')).toEqual([])
  })

  it.each([8, 0, -7, 7.5, Number.NaN])('nobody has the number %d: nothing is deleted', async (id) => {
    await refuses(id, BY_OPERATOR, 'gone')
    await refuses(id, ASKED, 'gone')
  })

  it('a person with photos is refused when the bucket is not bound, and the error names the setting', async () => {
    delete env.RECEIPTS
    expect((await refuses(BEN.id, ASKED, 'no-photo-store')).message).toContain('RECEIPTS')
    await refuses(BEN.id, BY_OPERATOR, 'no-photo-store')
    // The type forbids it. Letting the photos stay is the operator's to say, also for a caller the type did not stop.
    await refuses(BEN.id, { way: 'asked', evenIfPhotosStay: true } as RemovalWay, 'no-photo-store')
    sqlite.exec("DELETE FROM transaction_attachments WHERE owner = 'u7'")
    await removeUser(env, BEN.id, ASKED, run)
    expect(rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' }).users).toBe(0)
  })
})

describe('breaking cases: something changes between the rules and the batch', () => {
  /** Runs the batch after `meanwhile`, which the rules did not see. */
  const after =
    (meanwhile: () => void): RunBatch =>
    (statements) => {
      meanwhile()
      return run(statements)
    }

  it('a subscription claimed meanwhile stops the operator, and everything stays', async () => {
    let then: unknown
    const claimed = after(() => {
      seedSubscription(sqlite, BEN.id, '9000000000000001')
      then = state()
    })
    const error = await errorOf(removeUser(env, BEN.id, BY_OPERATOR, claimed))
    expect(error).toMatchObject({ name: 'RemovalRefused', why: 'renewing', renewing: [{ status: 1 }] })
    expect(state()).toEqual(then)
  })

  it.each([
    ['asked', ASKED],
    ['the operator', BY_OPERATOR],
  ])('removed meanwhile, the second removal is refused as gone (%s)', async (_who, how) => {
    let then: unknown
    const gone = async (statements: D1PreparedStatement[]) => {
      await removeUser(env, BEN.id, ASKED, run)
      then = state()
      return run(statements)
    }
    expect(await errorOf(removeUser(env, BEN.id, how, gone))).toMatchObject({ why: 'gone' })
    expect(state()).toEqual(then)
  })

  it('a guard the caller added that fails is the caller’s own error, and everything stays', async () => {
    const before = state()
    const guarded: RunBatch = (statements) => run([...statements, env.DB.prepare(guardSql('1 = 0'))])
    const error = await errorOf(removeUser(env, BEN.id, ASKED, guarded))
    expect(error).not.toBeInstanceOf(RemovalRefused)
    expect(String(error)).toContain('integer overflow')
    expect(state()).toEqual(before)
  })
})

describe('breaking cases: half a removal', () => {
  it('a batch that fails at any statement leaves the person whole, photos too, and a second call succeeds', async () => {
    let count = 0
    await removeUser(env, CLEO.id, ASKED, (statements) => {
      count = statements.length
      return run(statements)
    })
    expect(count).toBeGreaterThan(30)
    const before = state()
    const broken = env.DB.prepare('INSERT INTO users (id, created_at) VALUES (2, 1)')
    for (let at = 0; at <= count; at += 1) {
      const failing: RunBatch = (statements) => run(statements.toSpliced(at, 0, broken))
      expect(String(await errorOf(removeUser(env, BEN.id, ASKED, failing))), String(at)).toContain('UNIQUE')
      expect(state(), String(at)).toEqual(before)
    }
    expect(await removeUser(env, BEN.id, ASKED, run)).toEqual({ photosLeft: 0 })
    expect(photosUnder('u7')).toEqual([])
  })

  it('reads the photos’ keys, then runs the batch, then deletes the photos', async () => {
    const order: string[] = []
    const seen = watched((sql) => {
      if (/FROM transaction_attachments/.test(sql) && sql.startsWith('SELECT')) order.push('keys read')
    })
    const running: RunBatch = (statements) => {
      expect(photos.deletes).toEqual([])
      order.push('batch')
      return run(statements)
    }
    await removeUser(seen, BEN.id, ASKED, running)
    expect(order).toEqual(['keys read', 'batch'])
    expect(photos.deletes).toHaveLength(1)
  })

  it('a caller that does not run the batch is told so, and no photo is deleted', async () => {
    const before = state()
    const error = await errorOf(removeUser(env, BEN.id, ASKED, () => Promise.resolve()))
    expect(String(error)).toContain('still there')
    expect(state()).toEqual(before)
  })

  it('writes nothing except through the batch it hands over', async () => {
    const before = state()
    const reads = watched((sql) => expect(sql).toMatch(/^(SELECT|UPDATE|DELETE)/))
    const batch = vi.fn()
    reads.DB.batch = batch
    await errorOf(removeUser(reads, BEN.id, ASKED, () => Promise.reject(new Error('not run'))))
    expect(batch).not.toHaveBeenCalled()
    expect(state()).toEqual(before)
  })

  it('ends the sessions, then the data, then the sign-ins, then the person', async () => {
    const tables: string[] = []
    const seen = watched((sql) => {
      const write = /^(?:DELETE FROM|UPDATE) (\w+)/.exec(sql)
      if (write?.[1] !== undefined) tables.push(write[1])
    })
    await removeUser(seen, BEN.id, ASKED, run)
    expect(tables[0]).toBe('sessions')
    expect(tables.slice(-2)).toEqual(['user_identities', 'users'])
    expect(tables.indexOf('transactions')).toBe(1)
  })
})

describe('breaking cases: the batch is committed and its reply is lost', () => {
  const LOST = new Error('D1_ERROR: Network connection lost.')
  const lost: RunBatch = async (statements) => {
    await run(statements)
    throw LOST
  }
  /** `env` whose next batch is committed and answers `LOST`. After it every read fails `readsFail` times. */
  function losesOneReply(readsFail = 0): Env {
    let batches = 0
    let reads = readsFail
    const failing = watched(() => {
      if (batches > 0 && reads-- > 0) throw new Error('D1 is down')
    })
    const { DB } = env
    failing.DB.batch = async (statements) => {
      const answer = await DB.batch(statements)
      if ((batches += 1) === 1) throw LOST
      return answer as never
    }
    return failing
  }

  it.each([
    ['who asked', BEN, 'u7', ASKED],
    ['the operator removes', ANA, ANA.legacyOwner, BY_OPERATOR],
  ] as const)(
    'the photos of someone %s go all the same, and the answer says both',
    async (_who, { id }, owner, how) => {
      expect(await removeUser(env, id, how, lost)).toEqual({ photosLeft: 0, failure: LOST })
      expect(photosUnder(owner)).toEqual([])
    },
  )

  it('a caller that sends the batch again is told they are gone, and the photos go', async () => {
    const twice: RunBatch = (statements) => lost(statements).catch(() => run(statements))
    expect(await errorOf(removeUser(env, BEN.id, ASKED, twice))).toMatchObject({ why: 'gone' })
    expect(photosUnder('u7')).toEqual([])
  })

  it('at the old address it is an error, as ever, with the photos gone already', async () => {
    const losing = losesOneReply()
    expect(await errorOf(removeAtOldAddress(losing, ANA.legacyOwner))).toBe(LOST)
    expect(photosUnder(ANA.legacyOwner)).toEqual([])
    await removeAtOldAddress(losing, ANA.legacyOwner)
  })

  it.each([
    ['nobody could say whether they were gone', ANA.legacyOwner, 1],
    ['nobody’s row names the ledger', EVE, 0],
  ])('asking the old address again finishes the photos when %s', async (_why, email, readsFail) => {
    const others = [...photos.keys].filter((key) => !key.startsWith(email)).sort()
    const losing = losesOneReply(readsFail)
    expect(await errorOf(removeAtOldAddress(losing, email))).toBe(LOST)
    expect(photosUnder(email)).not.toEqual([])
    expect(rowsNamed(sqlite, { userId: -1, owner: email }).transaction_attachments).toBe(0)
    await removeAtOldAddress(losing, email)
    expect([...photos.keys].sort()).toEqual(others)
  })

  it('someone who asked cannot ask again, so the log names them before the batch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const said: unknown[] = []
    const cutOff: RunBatch = () => {
      said.push(...(warn.mock.calls.flat() as unknown[]))
      return Promise.reject(LOST)
    }
    await errorOf(removeUser(env, BEN.id, ASKED, cutOff))
    expect(said).toEqual(['removal: person 7 has 6 receipt object(s)'])
    warn.mockRestore()
  })
})

describe('breaking cases: photos', () => {
  it('a photo saved between the reading of the keys and the batch goes too', async () => {
    const saved: RunBatch = (statements) => {
      const columns = 'owner, transaction_id, object_key, content_type, byte_size'
      sqlite.exec(
        `INSERT INTO transaction_attachments (${columns}) VALUES ('u7', 4000, 'u7/4000/new.jpg', 'image/jpeg', 9)`,
      )
      photos.keys.add('u7/4000/new.jpg')
      return run(statements)
    }
    expect(await removeUser(env, BEN.id, ASKED, saved)).toEqual({ photosLeft: 0 })
    expect(photosUnder('u7')).toEqual([])
  })

  it('an address that starts like their key keeps its photos', async () => {
    photos.keys.add('u7/someone@example.com/12/photo.jpg')
    await removeUser(env, BEN.id, ASKED, run)
    expect(photosUnder('u7')).toEqual(['u7/someone@example.com/12/photo.jpg'])
  })

  it('a bucket that cannot be listed loses the photos their rows named, and the answer is not a clean one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    photos.failList = new Error('R2 is down')
    photos.keys.add('u7/4000/new.jpg')
    expect(await removeUser(env, BEN.id, BY_OPERATOR, run)).toEqual({ photosLeft: null })
    expect(photosUnder('u7')).toEqual(['u7/4000/new.jpg'])
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('an unknown number of receipt object(s)'))
    warn.mockRestore()
  })

  it('a key that starts with somebody else is left, whatever row names it', async () => {
    photos.keys.add('u70/1/unnamed.jpg')
    const cleos = photosUnder('u70')
    sqlite.exec("UPDATE transaction_attachments SET object_key = 'u70/1/unnamed.jpg' WHERE id = 4000")
    await removeUser(env, BEN.id, ASKED, run)
    expect(photosUnder('u70')).toEqual(cleos)
  })

  it('a bucket that fails leaves the person removed, counts what may be left and names where to look', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const bens = photosUnder('u7')
    photos.fail = new Error('R2 is down')
    expect(await removeUser(env, BEN.id, ASKED, run)).toEqual({ photosLeft: bens.length })
    expect(rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' }).users).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/6 receipt object\(s\) of person 7 .*R2 is down/))
    warn.mockRestore()
  })

  it('a read that fails after the batch is no error either: the person is gone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let done = false
    const failing = watched((sql) => {
      if (done && sql.startsWith('SELECT')) throw new Error('D1 is down')
    })
    const bens = photosUnder('u7')
    const running: RunBatch = async (statements) => {
      await run(statements)
      done = true
    }
    expect(await removeUser(failing, BEN.id, ASKED, running)).toEqual({ photosLeft: bens.length })
    expect(photosUnder('u7')).toEqual(bens)
    warn.mockRestore()
  })
})

const rowsOf = (
  rows: Record<string, string[]>,
  table: string,
) => rows[table] ?? []

/** The rows of `tables`, with the time the database stamps on a row by itself taken out: two worlds are a moment apart. */
const pick = (
  rows: Record<string, string[]>,
  tables: string[],
) =>
  Object.fromEntries(
    tables.map((table) => [
      table,
      rowsOf(rows, table).map((row) => row.replace(/"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d"/g, '"now"')),
    ]),
  )

describe('what is left of them', () => {
  it('every table has its place: a new one is added to testing/tablePlaces.ts, and to personTables.ts if it is theirs', () => {
    expect(Object.keys(everything(sqlite)).sort()).toEqual([...PLACED].sort())
  })

  it.each([ANA.id, BEN.id, CLEO.id])('each table that is emptied holds something of person %i to begin with', (id) => {
    const without = everything(people(id).db)
    const withThem = everything(sqlite)
    const unseeded = REMOVED.filter((table) => rowsOf(withThem, table).length <= rowsOf(without, table).length)
    expect(unseeded, 'seed these in testing/peopleKit.ts or peopleLedger.ts').toEqual([])
  })

  it.each([
    ['who asked', BEN, 'u7', 4, ASKED],
    ['the operator removed', BEN, 'u7', 4, BY_OPERATOR],
    ['with the free mark', CLEO, 'u70', 5, ASKED],
    ['with a ledger from the old address', ANA, ANA.legacyOwner, 3, BY_OPERATOR],
  ] as const)('someone %s: the database reads as if they had never been in it', async (_who, person, owner, n, how) => {
    const before = everything(sqlite)
    await removeUser(env, person.id, how, run)

    const { db, bucket } = people(person.id)
    const after = everything(sqlite)
    const never = everything(db)
    expect(pick(after, REMOVED)).toEqual(pick(never, REMOVED))
    const untouched = [...Object.keys(KEPT), ...Object.keys(NAMES_NOBODY), NOTES]
    expect(pick(after, untouched)).toEqual(pick(before, untouched))
    expect(photosUnder(owner)).toEqual([])
    const sessions = rowsOf(after, SESSIONS)
    const others = rowsOf(never, SESSIONS)
    expect([...photos.keys].sort()).toEqual([...bucket.keys].sort())
    // Only the ended mark stays, for the year in which a device may still come back and has to be told.
    const kept = sessions.filter((row) => !others.includes(row)).map((row) => JSON.parse(row) as { token_hash: string })
    expect(kept.map((row) => row.token_hash)).toEqual([`live-${n}`, `signed-out-${n}`])
    expect(sessions).toHaveLength(others.length + 2)
  })

  it('with a free month begun, a note per sign-in is all that is left, through the daily check, until its year is up', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-05-01T10:00:00.000Z') })
    try {
      env = { ...env, FREE_MONTH_NOTE_KEY: TEST_NOTE_KEY }
      sqlite.prepare("UPDATE users SET free_month_began_at = '2027-04-20T08:00:00.000Z' WHERE id = ?").run(BEN.id)
      await removeUser(env, BEN.id, ASKED, run)
      const never = people(BEN.id).db
      const neverEnv = { DB: sqliteD1(never) }
      const notesLeft = () => rowsOf(everything(sqlite), NOTES).map((row) => JSON.parse(row) as Record<string, string>)
      const asIfNever = () => expect(pick(everything(sqlite), REMOVED)).toEqual(pick(everything(never), REMOVED))
      /** The same clean-up over both worlds, which clears what is old of everybody else too. */
      const cleanUp = async (when: string) => {
        await clearEndedSignIns(neverEnv.DB, new Date(when))
        return clearEndedSignIns(env.DB, new Date(when))
      }
      asIfNever()
      expect(notesLeft()).toEqual([
        expect.objectContaining({ began_at: '2027-04-20T23:59:59.999Z', delete_at: '2028-05-01T23:59:59.999Z' }),
        expect.objectContaining({ began_at: '2027-04-20T23:59:59.999Z', delete_at: '2028-05-01T23:59:59.999Z' }),
      ])
      for (const row of notesLeft()) expect(JSON.stringify(row)).not.toMatch(/-sub-4|-handle-4|person-4|"u7"/)

      // The daily check for what a person left behind leaves the notes, and so does the clean-up before their day.
      expect(await clearWhatNobodyLeft(env)).toBe('left behind: nothing')
      expect(await cleanUp('2028-05-01T23:59:59.998Z')).toContain(', 0 free month note(s)')
      expect(notesLeft()).toHaveLength(2)
      asIfNever()
      // On its day both go, and nothing of them is left.
      expect(await cleanUp('2028-05-01T23:59:59.999Z')).toContain(', 2 free month note(s)')
      expect(notesLeft()).toEqual([])
      asIfNever()
    } finally {
      vi.useRealTimers()
    }
  })

  it('without a free month begun leaves no note, and needs no key to remove them', async () => {
    expect(env.FREE_MONTH_NOTE_KEY).toBeUndefined()
    await removeUser(env, BEN.id, ASKED, run)
    await removeAtOldAddress(env, EVE)
    expect(rowsOf(everything(sqlite), NOTES)).toEqual([])
  })

  it('nothing that names them at Google, at Apple or in the App Store stays in any row', async () => {
    await removeUser(env, BEN.id, ASKED, run)
    const rows = Object.values(everything(sqlite)).flat()
    for (const theirs of ['-sub-4', '-handle-4', 'refresh-4', 'tag-4"', '2000000000001004', '"u7"', 'u7/', 'key-4']) {
      expect(
        rows.filter((row) => row.includes(theirs)),
        theirs,
      ).toEqual([])
    }
  })

  it('their sessions answer as removed, one signed out before keeps its word, and no proof stays', async () => {
    const { token } = await createSession(env.DB, { userId: BEN.id, provider: 'google', surface: 'web' })
    const bens = await createSession(env.DB, { userId: CLEO.id, provider: 'google', surface: 'web' })
    await removeUser(env, BEN.id, ASKED, run)
    expect(await readSession(env.DB, token)).toEqual({ kind: 'ended', why: 'removed' })
    expect((await readSession(env.DB, bens.token)).kind).toBe('live')
    expect(
      sqlite
        .prepare(
          `SELECT token_hash, user_id, ended_why, proved_at, proved_provider, proved_subject
           FROM sessions WHERE token_hash IN ('live-4', 'signed-out-4') ORDER BY token_hash`,
        )
        .all(),
    ).toEqual([
      { token_hash: 'live-4', ended_why: 'removed', ...NOBODY },
      { token_hash: 'signed-out-4', ended_why: 'signed-out', ...NOBODY },
    ])
  })
  const NOBODY = { user_id: null, proved_at: null, proved_provider: null, proved_subject: null }

  it('their number is never given to somebody else', async () => {
    await removeUser(env, CLEO.id, ASKED, run)
    const next = sqlite.prepare("INSERT INTO users (created_at) VALUES ('2027-01-01') RETURNING id").get()
    expect(Number(next?.id)).toBeGreaterThan(CLEO.id)
  })
})

describe('inside changeWithProof, as the route that deletes an account will run it', () => {
  const NOW = new Date('2027-05-01T10:00:00.000Z')
  const FIRST = { provider: 'google', subject: 'google-sub-4' }
  const withProof =
    (session: string): RunBatch =>
    (statements) =>
      changeWithProof(env.DB, session, NOW, statements)

  it('removes the person with a proof, and the same request again removes nothing', async () => {
    expect(await stampProof(env.DB, 'live-4', FIRST, NOW)).toBe(true)
    expect(await removeUser(env, BEN.id, ASKED, withProof('live-4'))).toEqual({ photosLeft: 0 })
    const then = state()
    expect(await errorOf(removeUser(env, BEN.id, ASKED, withProof('live-4')))).toMatchObject({ why: 'gone' })
    expect(state()).toEqual(then)
  })

  it('without a proof that counts nobody is removed', async () => {
    const before = state()
    const error = await errorOf(removeUser(env, BEN.id, ASKED, withProof('live-4')))
    expect(error).toMatchObject({ status: 409, code: 'proof_required' })
    expect(state()).toEqual(before)
  })
})

describe('removeAtOldAddress', () => {
  it('removes the person of a ledger that was carried over, sign-ins and all', async () => {
    await removeAtOldAddress(env, '  Ana@Example.com ')
    const left = rowsNamed(sqlite, { userId: ANA.id, owner: ANA.legacyOwner })
    expect(Object.entries(left).filter(([table, rows]) => rows > 0 && !(table in KEPT))).toEqual([])
    expect(photosUnder(ANA.legacyOwner)).toEqual([])
  })

  it('deletes the ledger of an address nobody’s row names, its photos after it, and nobody else’s', async () => {
    const before = state()
    await removeAtOldAddress(env, EVE)
    const left = rowsNamed(sqlite, { userId: -1, owner: EVE })
    expect(Object.entries(left).filter(([table, rows]) => rows > 0 && !(table in KEPT))).toEqual([])
    const after = state()
    expect(after.photos).toEqual(before.photos.filter((key) => !key.startsWith(EVE)))
    expect(after.rows.users).toEqual(before.rows.users)
    expect(after.rows.transactions).toHaveLength(2 + 3 + 4 + 5)
  })

  it('a batch that fails leaves such a ledger whole, photos too', async () => {
    const before = state()
    const db = env.DB
    env.DB = {
      prepare: db.prepare.bind(db),
      batch: () => Promise.reject(new Error('D1 is down')),
    } as unknown as D1Database
    await expect(removeAtOldAddress(env, EVE)).rejects.toThrow('D1 is down')
    expect(state()).toEqual(before)
  })

  it('asked twice, or twice at once, finishes and never fails', async () => {
    await Promise.all([removeAtOldAddress(env, ANA.legacyOwner), removeAtOldAddress(env, ANA.legacyOwner)])
    const then = state()
    await removeAtOldAddress(env, ANA.legacyOwner)
    expect(state()).toEqual(then)
    expect(photosUnder(ANA.legacyOwner)).toEqual([])
  })

  it.each(['u7', ' U7 '])('never reaches somebody who signed up through the app (%s)', async (key) => {
    const before = state()
    await expect(removeAtOldAddress(env, key)).rejects.toThrow('not an address')
    expect(state()).toEqual(before)
  })

  it.each(['owner@example.com', ' OWNER@example.com '])('never removes the operator (%s)', async (email) => {
    const before = state()
    await expect(removeAtOldAddress(env, email)).rejects.toThrow('the operator')
    expect(state()).toEqual(before)
    // Also when no row says that the ledger is theirs, and for anybody when nothing says who the operator is.
    sqlite.exec('DELETE FROM user_identities WHERE user_id = 2; DELETE FROM store_tokens WHERE user_id = 2')
    sqlite.exec('DELETE FROM sessions WHERE user_id = 2; DELETE FROM users WHERE id = 2')
    await expect(removeAtOldAddress(env, email)).rejects.toThrow('the operator')
    await expect(removeAtOldAddress({ ...env, OWNER_EMAIL: '' }, EVE)).rejects.toThrow('Owner not configured')
    expect(photosUnder(OPERATOR.legacyOwner)).toHaveLength(3)
    expect(photosUnder(EVE)).not.toEqual([])
    await removeAtOldAddress(env, ANA.legacyOwner)
    expect(photosUnder(ANA.legacyOwner)).toEqual([])
  })

  it('asks the database nothing for a blank address', async () => {
    const untouched = watched(() => expect.unreachable())
    untouched.DB.batch = () => expect.unreachable()
    await removeAtOldAddress(untouched, '   ')
  })

  it('answers 409 and deletes nothing while the person’s subscription renews', async () => {
    seedSubscription(sqlite, ANA.id, '9000000000000001')
    const before = state()
    expect(await errorOf(removeAtOldAddress(env, ANA.legacyOwner))).toMatchObject({
      status: 409,
      code: 'subscription_renews',
    })
    expect(state()).toEqual(before)
  })

  it.each([ANA.legacyOwner, EVE])('works as before with no bucket bound, and says what stayed (%s)', async (email) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    delete env.RECEIPTS
    const kept = photosUnder(email)
    await removeAtOldAddress(env, email)
    expect(rowsNamed(sqlite, { userId: -1, owner: email }).transactions).toBe(0)
    expect(photosUnder(email)).toEqual(kept)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
