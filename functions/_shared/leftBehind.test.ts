// @vitest-environment node
/**
 * The daily check for what a removed person left behind, over the real migrations. The breaking cases come first: each is
 * a way it could delete something of somebody who is still there. Everyone here is invented.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import worker from '#workers/backup-cron/src/index.ts'
import { createD1ExpenseRepository } from './adapters/d1ExpenseRepository'
import { LEDGER_TABLES, NUMBERED_TABLES } from './auth/personTables'
import { removeUser } from './auth/removeUser'
import { bumpRevision } from './dbRevision'
import type { Env } from './env'
import { MAX_PEOPLE, MAX_ROWS, clearWhatNobodyLeft } from './leftBehind'
import { backupBucket } from './testing/backupBucket'
import { everything, rowsNamed, seedPerson } from './testing/peopleKit'
import { photoBucket, put, seedLedgerOf, type PhotoBucket } from './testing/peopleLedger'
import { KEPT, NOTES, PLACED, REMOVED, SESSIONS } from './testing/tablePlaces'

const ANA = { id: 3, legacyOwner: 'ana@example.com', email: 'ana@example.com', free: 'founding' }
const BEN = { id: 7 }
/** Her number starts like Ben's. */
const CLEO = { id: 70 }
/** Approved at the old address since, so no `users` row. */
const EVE = 'eve@example.com'
/** An address that starts like Ben's key and has a slash in it. */
const ODD = 'u7/someone@example.com'

let sqlite: DatabaseSync
let photos: PhotoBucket
let env: Env

beforeEach(() => {
  sqlite = migratedDatabase()
  sqlite.exec('DELETE FROM settings; DELETE FROM users')
  photos = photoBucket()
  seedPerson(sqlite, photos, ANA, 3)
  seedPerson(sqlite, photos, BEN, 4)
  seedPerson(sqlite, photos, CLEO, 5)
  seedLedgerOf(sqlite, photos, EVE, 6)
  seedLedgerOf(sqlite, photos, ODD, 8)
  env = { DB: sqliteD1(sqlite), RECEIPTS: photos.bucket }
})

afterEach(() => vi.restoreAllMocks())

const state = () => ({ rows: everything(sqlite), photos: [...photos.keys].sort() })
const sweep = () => clearWhatNobodyLeft(env)
const remove = (id: number) => removeUser(env, id, { way: 'asked' }, (statements) => env.DB.batch(statements))
const photosUnder = (owner: string) => [...photos.keys].filter((key) => key.startsWith(`${owner}/`))

/** It refuses or finds nothing, and every row and photo is as it was. */
async function leavesAll(work: () => Promise<unknown>): Promise<void> {
  const before = state()
  await work()
  expect(state()).toEqual(before)
}

/** The person's row alone goes, so that everything else of theirs is nobody's: more than any removal could leave. */
function orphan(id: number): void {
  sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
  sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(id)
  sqlite.prepare('DELETE FROM users WHERE id = ?').run(id)
}

describe('breaking cases: what belongs to somebody is never deleted', () => {
  it('with everybody there it deletes nothing, ledgers of the old address without a person included', async () => {
    await leavesAll(async () => {
      expect(await sweep()).toBe('left behind: nothing')
    })
  })

  it('a removed person’s rows go, and nobody else’s, however alike their keys are', async () => {
    const others = () => [CLEO, ANA].map(({ id }) => rowsNamed(sqlite, { userId: id, owner: id === 70 ? 'u70' : EVE }))
    const before = others()
    const kept = [...photos.keys].filter((key) => !key.startsWith('u7/') || key.startsWith(ODD)).sort()
    expect(kept.some((key) => key.startsWith(ODD))).toBe(true)
    orphan(BEN.id)
    await sweep()
    expect(others()).toEqual(before)
    expect([...photos.keys].sort()).toEqual(kept)
    expect(everything(sqlite).transactions).toHaveLength(3 + 5 + 6 + 8)
  })

  it('a number that was never given out is nobody’s to delete: the count of people may be behind', async () => {
    seedLedgerOf(sqlite, photos, 'u71', 1)
    seedLedgerOf(sqlite, photos, 'u900', 2)
    await leavesAll(async () => {
      expect(await sweep()).toBe('left behind: nothing')
    })
  })

  it.each(['u07', 'U7', 'u7 ', 'u7@example.com', '7', 'u', 'u-7', 'u7.0', 'u8e0'])(
    'a key that is not exactly a number’s is left (%s)',
    async (owner) => {
      orphan(BEN.id)
      await sweep()
      put(sqlite, 'owner_revision', { owner, token: 'x' })
      photos.keys.add(`${owner}/1/photo.jpg`)
      await leavesAll(sweep)
    },
  )

  it('a database with nobody in it stops it: that is not how people leave', async () => {
    sqlite.exec('DELETE FROM sessions; DELETE FROM user_identities; DELETE FROM users')
    await leavesAll(async () => {
      await expect(sweep()).rejects.toThrow('no people at all')
    })
  })

  it('a new database, where nobody signed up yet, is not that', async () => {
    const empty = sqliteD1(migratedDatabase())
    expect(await clearWhatNobodyLeft({ DB: empty })).toContain('left behind: nobody was ever removed')
  })

  it('a table of people that cannot be read stops it', async () => {
    orphan(BEN.id)
    const db = env.DB
    const prepare = (sql: string) => {
      if (/FROM users/.test(sql)) throw new Error('D1 is down')
      return db.prepare(sql)
    }
    const down = { ...env, DB: { prepare, batch: db.batch.bind(db) } as unknown as D1Database }
    await leavesAll(async () => {
      await expect(clearWhatNobodyLeft(down)).rejects.toThrow('D1 is down')
    })
  })

  it('somebody who signs up and saves a photo while it runs keeps it', async () => {
    const { bucket } = photos
    const list = bucket.list.bind(bucket)
    env.RECEIPTS = {
      ...bucket,
      list: async (options: R2ListOptions) => {
        if (options.delimiter !== undefined && options.cursor === undefined) {
          sqlite.exec("INSERT INTO users (created_at) VALUES ('2027-05-01')")
          photos.keys.add('u71/1/photo.jpg')
        }
        return list(options)
      },
    }
    expect(await sweep()).toBe('left behind: nothing')
    expect(photosUnder('u71')).toHaveLength(1)
  })
})

describe('breaking cases: more than a removal can leave, where nothing of anybody is deleted', () => {
  /** `n` people past the highest number seeded, each with one row, or one photo, or both. */
  const people = (
    n: number,
    { rows = true, files = true } = {},
  ) => {
    sqlite.exec("UPDATE sqlite_sequence SET seq = 600 WHERE name = 'users'")
    for (let id = 101; id <= 100 + n; id += 1) {
      if (rows) put(sqlite, 'owner_revision', { owner: `u${id}`, token: 'x' })
      if (files) photos.keys.add(`u${id}/1/photo.jpg`)
    }
  }
  /** `n` labels of Ben's, after a removal that left his photos behind. */
  const bensLabels = async (n: number) => {
    photos.fail = new Error('R2 is down')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await remove(BEN.id)
    photos.fail = null
    const add = sqlite.prepare("INSERT INTO labels (owner, name, color) VALUES ('u7', ?, '#336699')")
    for (let i = 0; i < n; i += 1) add.run(`Label ${i}`)
  }

  it(`${MAX_PEOPLE} people are cleared, rows and photos, and one more stops it`, async () => {
    people(MAX_PEOPLE + 1)
    await leavesAll(async () => {
      await expect(sweep()).rejects.toThrow('found 21 row(s) and photos of 21 people')
    })
    sqlite.exec("DELETE FROM owner_revision WHERE owner = 'u101'")
    for (const key of photosUnder('u101')) photos.keys.delete(key)
    const line = await sweep()
    expect(line).toContain('(owner_revision 20)')
    expect(line).toContain('deleted 20 photo file(s)')
  })

  it(`${MAX_PEOPLE} people are cleared beside a folder of a removed number that holds an address's photos alone`, async () => {
    people(MAX_PEOPLE)
    const addresses = 'u501/someone@example.com/1/photo.jpg'
    photos.keys.add(addresses)
    const line = await sweep()
    expect(line).toContain('deleted 20 photo file(s)')
    expect(line).not.toContain('501')
    expect(photos.keys).toContain(addresses)
  })

  it.each([
    ['rows alone, and one with photos alone', { files: false }, () => photos.keys.add('u501/1/photo.jpg')],
    [
      'photos alone, and one with rows alone',
      { rows: false },
      () => put(sqlite, 'owner_revision', { owner: 'u501', token: 'x' }),
    ],
  ])(`${MAX_PEOPLE} people with %s, are too many together`, async (_, alone, oneMore) => {
    people(MAX_PEOPLE, alone)
    oneMore()
    await leavesAll(async () => {
      await expect(sweep()).rejects.toThrow('of 21 people')
    })
  })

  it(`${MAX_ROWS} rows are cleared with the photos, and one more stops it with both kept`, async () => {
    await bensLabels(MAX_ROWS + 1)
    await leavesAll(async () => {
      await expect(sweep()).rejects.toThrow(`found ${MAX_ROWS + 1} row(s) and photos of 1 people`)
    })
    expect(photosUnder('u7').filter((key) => !key.startsWith(ODD))).toHaveLength(6)
    sqlite.exec("DELETE FROM labels WHERE owner = 'u7' AND name = 'Label 0'")
    expect(await sweep()).toBe(
      'left behind: deleted rows of removed person 7 (labels 5000); deleted 6 photo file(s) of removed person 7',
    )
  })

  it('somebody whose `users` row was lost keeps a whole ledger and every photo', async () => {
    put(sqlite, 'users', { id: 9, created_at: '2027-01-01' })
    const add = sqlite.prepare("INSERT INTO labels (owner, name, color) VALUES ('u9', ?, '#336699')")
    for (let i = 0; i < 5_004; i += 1) add.run(`Label ${i}`)
    for (let i = 0; i < 40; i += 1) photos.keys.add(`u9/${5000 + i}/photo.jpg`)
    orphan(9)
    await leavesAll(async () => {
      await expect(sweep()).rejects.toThrow('found 5004 row(s) and photos of 1 people')
    })
  })
})

describe('what it clears', () => {
  it('what a request that was already running wrote after the removal, so no backup of them is made again', async () => {
    await remove(BEN.id)
    const repo = createD1ExpenseRepository(env)
    const clean = state()
    expect(await repo.listOwners()).not.toContain('u7')
    await bumpRevision(env.DB, 'u7')
    put(sqlite, 'settings', { owner: 'u7', opening_cash_cents: 0 })
    photos.keys.add('u7/4000/late.jpg')
    photos.keys.add('u7/4000/late_thumb.jpg')
    expect(await repo.listOwners()).toContain('u7')

    expect(await sweep()).toBe(
      'left behind: deleted rows of removed person 7 (settings 1, owner_revision 1); ' +
        'deleted 2 photo file(s) of removed person 7',
    )
    expect(state()).toEqual(clean)
    expect(await repo.listOwners()).not.toContain('u7')
    expect(await sweep()).toBe('left behind: nothing')
  })

  it('the photos of a removal whose last read failed, and nothing else', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let done = false
    const db = env.DB
    const prepare = (sql: string) => {
      if (done && sql.startsWith('SELECT')) throw new Error('D1 is down')
      return db.prepare(sql)
    }
    const failing = { ...env, DB: { prepare, batch: db.batch.bind(db) } as unknown as D1Database }
    const bens = photosUnder('u7').filter((key) => !key.startsWith(ODD))
    const kept = [...photos.keys].filter((key) => !bens.includes(key)).sort()
    const removal = await removeUser(failing, BEN.id, { way: 'asked' }, async (statements) => {
      await db.batch(statements)
      done = true
    })
    expect(removal).toEqual({ photosLeft: bens.length })
    const rows = everything(sqlite)
    expect(await sweep()).toBe(`left behind: deleted ${bens.length} photo file(s) of removed person 7`)
    expect(state()).toEqual({ rows, photos: kept })
  })

  it('every table a removal empties, so one added later is looked at too', async () => {
    expect(Object.keys(everything(sqlite)).sort()).toEqual([...PLACED].sort())
    orphan(BEN.id)
    const before = everything(sqlite)
    await sweep()
    const left = rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' })
    // A request for access is only ever made under an address, at the old one.
    expect(Object.entries(left).filter(([table, n]) => n > 0 && table !== 'access_requests')).toEqual([])
    // Two have no column that names the person, and go with the row they belong to.
    const gone = (table: string) => (before[table]?.length ?? 0) - (everything(sqlite)[table]?.length ?? 0)
    // `orphan` took the first two already.
    const apart = ['users', 'user_identities', 'access_requests']
    expect(REMOVED.filter((table) => !apart.includes(table) && gone(table) === 0)).toEqual([])
    const after = everything(sqlite)
    for (const table of [...Object.keys(KEPT), SESSIONS, NOTES]) expect(after[table], table).toEqual(before[table])
  })

  it('never a table that is kept on purpose', () => {
    const looked: string[] = [...LEDGER_TABLES, ...NUMBERED_TABLES.map(({ table }) => table)]
    expect(looked.filter((table) => table in KEPT || table === SESSIONS || table === NOTES)).toEqual([])
    expect(looked.filter((table) => !REMOVED.includes(table))).toEqual([])
  })

  it('photos of somebody whose rows are all gone, which nothing else would ever name', async () => {
    photos.fail = new Error('R2 is down')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await remove(BEN.id)
    const left = photosUnder('u7').filter((key) => !key.startsWith(ODD))
    expect(left).toHaveLength(6)
    await expect(sweep()).rejects.toThrow('R2 is down')
    photos.fail = null
    expect(await sweep()).toBe('left behind: deleted 6 photo file(s) of removed person 7')
    expect(photosUnder('u7').every((key) => key.startsWith(ODD))).toBe(true)
  })

  it('deletes all the rows or none, and then no photos', async () => {
    orphan(BEN.id)
    sqlite.exec("CREATE TRIGGER stop BEFORE DELETE ON owner_revision BEGIN SELECT RAISE(ABORT, 'the last one'); END")
    await leavesAll(async () => {
      await expect(sweep()).rejects.toThrow('the last one')
    })
  })

  /** `env` whose counting batch is followed by `meanwhile`, before anything is deleted. */
  function racing(meanwhile: () => void): Env {
    const db = env.DB
    let counted = false
    const batch = async (statements: D1PreparedStatement[]) => {
      const results = await db.batch(statements)
      if (!counted && statements.length > 2) {
        counted = true
        meanwhile()
      }
      return results
    }
    return { ...env, DB: { prepare: db.prepare.bind(db), batch } as unknown as D1Database }
  }
  const stillThere = (before: ReturnType<typeof state>) => {
    const after = state()
    for (const [table, rows] of Object.entries(before.rows))
      expect(after.rows[table]).toEqual(expect.arrayContaining(rows))
    expect(after.photos).toEqual(before.photos)
  }

  it.each([
    ['a row is written for them', () => put(sqlite, 'labels', { owner: 'u7', name: 'Late', color: '#336699' })],
    ['they are back', () => sqlite.exec("INSERT INTO users (id, created_at) VALUES (7, '2027-05-01')")],
  ])('deletes only what it counted: when %s meanwhile, nothing', async (_, meanwhile) => {
    orphan(BEN.id)
    const before = state()
    await expect(clearWhatNobodyLeft(racing(meanwhile))).rejects.toThrow('changed while they were counted')
    stillThere(before)
  })

  it('a row written meanwhile where they had none is left for the next run', async () => {
    orphan(BEN.id)
    sqlite.exec("DELETE FROM settings WHERE owner = 'u7'")
    const late = () => put(sqlite, 'settings', { owner: 'u7', opening_cash_cents: 0 })
    expect(await clearWhatNobodyLeft(racing(late))).not.toMatch(/[ (]settings \d/)
    expect(rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' }).settings).toBe(1)
    expect(await sweep()).toBe('left behind: deleted rows of removed person 7 (settings 1)')
  })

  it('reads no table whole but the small ones: a few rows a person, or a few minutes’ worth', () => {
    const plan = (
      table: string,
      column: string,
    ) =>
      sqlite
        .prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) FROM ${table} WHERE ${column} IN (SELECT value FROM json_each(?))`)
        .all('["u7"]')
        .map((row) => String(row.detail))
        .join('; ')
    const places = [
      ...LEDGER_TABLES.map((table) => ({ table, column: 'owner' })),
      ...NUMBERED_TABLES.map(({ table, column }) => ({ table, column })),
    ]
    const whole = places.filter(({ table, column }) => new RegExp(`SCAN ${table}\\b`).test(plan(table, column)))
    expect([...new Set(whole.map(({ table }) => table))]).toEqual([
      'categories',
      'accounts',
      'sign_in_flows',
      'sign_in_attempts',
    ])
  })
})

describe('in the daily run', () => {
  const daily = (with_: Env) => worker.scheduled({} as ScheduledController, with_, {} as ExecutionContext)
  let lines: () => string[]

  beforeEach(async () => {
    // Before these people signed in: the run also takes the proof of a sign-in off a session once it is old.
    vi.setSystemTime('2026-12-15T03:00:00.000Z')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // The sweep runs after the check and says its own line; its tests are in `sweep/`.
    lines = () => warn.mock.calls.map(([line]) => String(line)).filter((line) => !line.startsWith('sweep: '))
    photos.fail = new Error('R2 is down')
    await remove(BEN.id)
    photos.fail = null
    await bumpRevision(env.DB, 'u7')
  })

  afterEach(() => vi.useRealTimers())

  it('runs after a whole backup', async () => {
    await daily({ ...env, BACKUPS: backupBucket().binding })
    expect(lines().slice(-1)).toEqual([
      'left behind: deleted rows of removed person 7 (owner_revision 1); deleted 6 photo file(s) of removed person 7',
    ])
  })

  it('without the photo bucket bound it clears the rows and says photos were not looked for', async () => {
    await daily({ DB: env.DB, BACKUPS: backupBucket().binding })
    expect(lines().at(-1)).toBe(
      'left behind: deleted rows of removed person 7 (owner_revision 1); RECEIPTS binding not configured — photos not looked for',
    )
  })

  const failingBackup = () => {
    const { binding } = backupBucket()
    return { ...env, BACKUPS: { ...binding, put: () => Promise.reject(new Error('full')) } as unknown as R2Bucket }
  }
  const unfinished = () => ({
    ...env,
    BACKUPS: backupBucket().binding,
    BACKUP_MODE: 'chunked',
    BACKUP_STEP_MAX_OPERATIONS: '1',
    BACKUP_STEP_MAX_ROWS: '100',
  })

  it.each([
    ['there is no backup bucket', () => env, 'BACKUPS binding not configured'],
    ['the backup failed', failingBackup, 'ended sign-ins'],
    ['the backup continues in the next invocation', unfinished, 'continues in the next invocation'],
  ])('deletes nothing when %s: its rows would come back from no backup', async (_, setUp, said) => {
    const with_ = setUp()
    await leavesAll(() => daily(with_).catch(() => undefined))
    expect(lines().slice(-4).join('\n')).toContain(said)
    // Capture is in no backup, so its clean-up runs whatever happened to the backup.
    expect(lines().at(-2)).toMatch(/^capture: \d+ message/)
    expect(lines().at(-1)).toBe('left behind: not looked for, since today’s backup is not whole')
  })

  it('the sweep runs last, every night, and says whether removal is on', async () => {
    const warn = vi.mocked(console.warn)
    await daily({ ...env, BACKUPS: backupBucket().binding })
    expect(String(warn.mock.calls.at(-1)?.[0])).toMatch(/^sweep: removal off, /)
  })

  it('the worker is given the bucket the photos are in', () => {
    const read = (path: string) => readFileSync(join(import.meta.dirname, '../..', path), 'utf8')
    const bucket = /const BUCKET = '(\w+)'/.exec(read('scripts/setup-receipts-infrastructure.mjs'))?.[1]
    expect(bucket).toBeDefined()
    expect(read('workers/backup-cron/wrangler.toml')).toContain(`binding = "RECEIPTS"\nbucket_name = "${bucket}"`)
  })

  it('and only the deployments that read the same database put photos there', () => {
    const script = readFileSync(join(import.meta.dirname, '../../scripts/setup-receipts-infrastructure.mjs'), 'utf8')
    expect(/const ENVIRONMENTS = (\[.*\])/.exec(script)?.[1]).toBe("['production']")
  })
})
