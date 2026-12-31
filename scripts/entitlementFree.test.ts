// @vitest-environment node
// The operator's command for the free mark, against a database built from the real migrations. Wrangler is played by a
// function that runs the statement it is handed, so no test needs Cloudflare. Every person and number is invented.
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { getEntitlement } from '#functions/_shared/entitlement/entitlement.ts'
import { applyMigration, migratedDatabase, migrationFiles, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { main } from './entitlement-free'

const NOW = new Date('2027-05-01T10:00:00.000Z')
const SIGNED_UP = '2027-01-01T00:00:00.000Z'
const DB = 'some-db'

let sqlite: DatabaseSync
/** The statements wrangler was asked to run, and everything printed, in the order it happened. */
let events: string[]
/** Runs just before a write reaches the database: something else getting there first. */
let beforeWrite: () => void

const isWrite = (sql: string) => !/^SELECT\b/i.test(sql)

function exec(
  command: string,
  args: string[],
): string {
  const sql = args[args.length - 1]
  expect([command, ...args.slice(0, -1)]).toEqual(
    'npx wrangler d1 execute some-db --remote --json --command'.split(' '),
  )
  if (isWrite(sql)) beforeWrite()
  events.push(`sql: ${sql}`)
  return JSON.stringify([{ results: sqlite.prepare(sql).all(), success: true }])
}

async function run(
  args: string,
  using: typeof exec = exec,
  now = () => NOW,
): Promise<{ code: number; said: string }> {
  events = []
  const code = await main(args.split(' ').filter(Boolean), {
    exec: using,
    log: (line) => events.push(`out: ${line}`),
    fail: (line) => events.push(`err: ${line}`),
    now,
  })
  return { code, said: events.filter((e) => !e.startsWith('sql: ')).join('\n') }
}

const writes = () => events.filter((e) => e.startsWith('sql: ')).filter((e) => isWrite(e.slice(5)))

function addPerson({ free = null, since = null }: { free?: string | null; since?: string | null }): number {
  const row = sqlite
    .prepare('INSERT INTO users (email, free_reason, not_entitled_since, created_at) VALUES (?, ?, ?, ?) RETURNING id')
    .get('person@example.com', free, since, SIGNED_UP)
  return Number(row?.id)
}

/** A subscription Apple called active when last asked, paid until `expires`. */
function addSubscription(
  userId: number,
  expires: string,
  { checked = SIGNED_UP, bound = SIGNED_UP } = {},
): void {
  sqlite
    .prepare(
      `INSERT INTO apple_subscriptions (original_transaction_id, user_id, environment, product_id, status, expires_at,
         auto_renew, in_intro_offer, apple_signed_at, checked_at, bound_at)
       VALUES ('1000', ?, 'Production', 'plan', 1, ?, 0, 0, ?, ?, ?)`,
    )
    .run(userId, expires, SIGNED_UP, checked, bound)
}

const everyone = () => sqlite.prepare('SELECT * FROM users ORDER BY id').all()
const markOf = (id: number) =>
  ({ ...sqlite.prepare('SELECT free_reason, not_entitled_since FROM users WHERE id = ?').get(id) }) as {
    free_reason: string | null
    not_entitled_since: string | null
  }
const entitlement = (id: number) => getEntitlement(sqliteD1(sqlite), id, NOW)

beforeEach(() => {
  sqlite = migratedDatabase()
  beforeWrite = () => undefined
})

describe('giving the free mark', () => {
  it('says what it would change and how much the person has stored, and writes nothing without --apply', async () => {
    const id = addPerson({ since: SIGNED_UP })
    const other = addPerson({ since: SIGNED_UP })
    for (const owner of [`u${id}`, `u${id}`, `u${other}`]) {
      sqlite.prepare('INSERT INTO categories (name, owner) VALUES (hex(randomblob(8)), ?)').run(owner)
    }
    const before = everyone()

    const { code, said } = await run(`${DB} ${id} --reason family`)

    expect(code).toBe(1)
    expect(said).toContain('0 transactions, 0 accounts, 2 categories')
    expect(said).toContain(`now:    free_reason = NULL, not_entitled_since = '${SIGNED_UP}'`)
    expect(said).toContain("change: free_reason = 'family', not_entitled_since = NULL")
    expect(said).toContain('Nothing written')
    expect(writes()).toEqual([])
    expect(everyone()).toEqual(before)
  })

  it('with --apply writes the mark and clears the clock, for that person alone', async () => {
    const id = addPerson({ since: SIGNED_UP })
    const other = addPerson({ since: SIGNED_UP })

    const { code } = await run(`${DB} ${id} --reason family --apply`)

    expect(code).toBe(0)
    expect(writes()).toHaveLength(1)
    expect(markOf(id)).toEqual({ free_reason: 'family', not_entitled_since: null })
    expect(markOf(other)).toEqual({ free_reason: null, not_entitled_since: SIGNED_UP })
    expect(await entitlement(id)).toMatchObject({ state: 'free', entitled: true, removeAfter: null })
  })

  it('prints the plan before the write, and after it what the database says the row holds', async () => {
    const id = addPerson({ since: SIGNED_UP })
    // A trigger stands in for anything that makes the stored row differ from what was asked for.
    sqlite.exec(`CREATE TRIGGER altered BEFORE UPDATE OF free_reason ON users WHEN NEW.free_reason = 'family'
                 BEGIN SELECT RAISE(ABORT, 'refused by the database'); END`)
    const refused = await run(`${DB} ${id} --reason family --apply`)
    expect(refused.code).toBe(2)
    expect(refused.said).not.toContain('Written')

    await run(`${DB} ${id} --reason friend --apply`)
    const at = events.findIndex((e) => isWrite(e.replace(/^sql: /, '')) && e.startsWith('sql: '))
    expect(events.slice(0, at).join('\n')).toContain("change: free_reason = 'friend'")
    expect(events.slice(at + 1)).toEqual([
      `out: Written to ${DB}, person ${id}: free_reason = 'friend', not_entitled_since = NULL`,
    ])
  })

  it('prints the row as wrangler answered it, not as it was asked for', async () => {
    const id = addPerson({ since: SIGNED_UP })
    const answering = (
      command: string,
      args: string[],
    ) =>
      isWrite(args[args.length - 1])
        ? JSON.stringify([{ results: [{ free_reason: 'other', not_entitled_since: 'x' }] }])
        : exec(command, args)
    const { said } = await run(`${DB} ${id} --reason family --apply`, answering)
    expect(said).toContain(`Written to ${DB}, person ${id}: free_reason = 'other', not_entitled_since = 'x'`)
  })

  it('clears a clock left running on someone already free, and has nothing to do once that is done', async () => {
    const id = addPerson({ free: 'family', since: SIGNED_UP })
    expect((await run(`${DB} ${id} --reason family --apply`)).code).toBe(0)
    expect(markOf(id)).toEqual({ free_reason: 'family', not_entitled_since: null })

    const again = await run(`${DB} ${id} --reason family --apply`)
    expect(again.code).toBe(0)
    expect(again.said).toContain('Nothing to do')
    expect(writes()).toEqual([])
  })
})

describe('taking the free mark back', () => {
  it('writes nothing without --apply', async () => {
    const id = addPerson({ free: 'family' })
    const before = everyone()
    const { code, said } = await run(`${DB} ${id} --remove`)
    expect(code).toBe(1)
    expect(said).toContain(`change: free_reason = NULL, not_entitled_since = '${NOW.toISOString()}'`)
    expect(said).toContain('may be removed from 2027-07-30T10:00:00.000Z')
    expect(writes()).toEqual([])
    expect(everyone()).toEqual(before)
  })

  it('starts the clock now, even when the column still held an older date', async () => {
    for (const since of [null, SIGNED_UP]) {
      const id = addPerson({ free: 'family', since })
      expect((await run(`${DB} ${id} --remove --apply`)).code).toBe(0)
      expect(markOf(id)).toEqual({ free_reason: null, not_entitled_since: NOW.toISOString() })
      expect(await entitlement(id)).toMatchObject({ entitled: false, removeAfter: '2027-07-30T10:00:00.000Z' })
    }
  })

  it('starts the clock now when a subscription ended long ago, so the 90 days are not already over', async () => {
    const id = addPerson({ free: 'family' })
    addSubscription(id, '2026-02-01T00:00:00.000Z')
    await run(`${DB} ${id} --remove --apply`)
    expect(markOf(id).not_entitled_since).toBe(NOW.toISOString())
  })

  it('leaves the clock clear while a subscription still gives access', async () => {
    const id = addPerson({ free: 'family' })
    addSubscription(id, '2027-06-01T00:00:00.000Z')
    const { code, said } = await run(`${DB} ${id} --remove --apply`)
    expect(code).toBe(0)
    expect(said).toContain('They may still write, by their subscription (paying).')
    expect(markOf(id)).toEqual({ free_reason: null, not_entitled_since: null })
    expect(await entitlement(id)).toMatchObject({ state: 'paying', entitled: true })
  })

  it('does not touch the clock of someone who has no mark', async () => {
    const id = addPerson({ since: SIGNED_UP })
    const { code, said } = await run(`${DB} ${id} --remove --apply`)
    expect(code).toBe(0)
    expect(said).toContain('has no free mark')
    expect(writes()).toEqual([])
    expect(markOf(id).not_entitled_since).toBe(SIGNED_UP)
  })

  it('refuses a carried-over ledger, marked or not, and never prints its address', async () => {
    sqlite = migratedDatabase('0048')
    sqlite.exec("DELETE FROM settings; INSERT INTO allowed_users (email, status) VALUES ('ana@example.com', 'active')")
    for (const file of ['0049_users_and_sessions.sql', '0050_subscriptions.sql', '0054_free_month.sql'])
      applyMigration(sqlite, file)
    const [{ id }] = everyone()

    for (const reason of ['founding', null]) {
      sqlite.prepare('UPDATE users SET free_reason = ?').run(reason)
      const { code, said } = await run(`${DB} ${Number(id)} --remove --apply`)
      expect(code).toBe(2)
      expect(said).toContain('err: Refused')
      expect(said).not.toContain('@')
      expect(writes()).toEqual([])
      expect(markOf(Number(id)).free_reason).toBe(reason)
    }
  })
})

describe('the ledger it shows', () => {
  it('of a carried-over person is the one at their address, not under their number', async () => {
    sqlite = migratedDatabase('0048')
    sqlite.exec("DELETE FROM settings; INSERT INTO allowed_users (email, status) VALUES ('ana@example.com', 'active')")
    for (const file of migrationFiles().filter((name) => name > '0049')) applyMigration(sqlite, file)
    const id = Number(everyone()[0]?.id)
    const add = sqlite.prepare('INSERT INTO categories (name, owner) VALUES (hex(randomblob(8)), ?)')
    for (const owner of ['ana@example.com', 'ana@example.com', `u${id}`]) add.run(owner)

    const { code, said } = await run(`${DB} ${id} --reason family`)
    expect(code).toBe(1)
    expect(said).toContain('Their ledger: 0 transactions, 0 accounts, 2 categories.')
    expect(said).not.toContain('@')
  })
})

describe('a person who is not there', () => {
  it('refuses a number never given out and the number of someone removed', async () => {
    addPerson({})
    const removed = addPerson({})
    sqlite.prepare('DELETE FROM users WHERE id = ?').run(removed)
    const before = everyone()
    for (const id of [removed, removed + 100]) {
      for (const what of ['--reason family', '--remove']) {
        const { code, said } = await run(`${DB} ${id} ${what} --apply`)
        expect(code).toBe(2)
        expect(said).toContain(`err: Refused: there is no person ${id} in ${DB}`)
        expect(writes()).toEqual([])
      }
    }
    expect(everyone()).toEqual(before)
  })
})

describe('a person who changes between the read and the write', () => {
  it.each([
    ['is removed', '--reason family', 'DELETE FROM users'],
    ['is marked by someone else', '--reason family', "UPDATE users SET free_reason = 'other'"],
    ['stops being entitled', '--reason family', "UPDATE users SET not_entitled_since = '2027-04-30T00:00:00.000Z'"],
    [
      'has a subscription checked with Apple',
      '--remove',
      "UPDATE apple_subscriptions SET checked_at = '2027-05-01T10:00:00.001Z'",
    ],
    ['has a subscription bound', '--remove', "UPDATE apple_subscriptions SET bound_at = '2027-05-01T10:00:00.001Z'"],
  ])('who %s is left as they then are', async (_what, request, meanwhile) => {
    const id = addPerson(request === '--remove' ? { free: 'family' } : {})
    addSubscription(id, '2026-02-01T00:00:00.000Z')
    let then: unknown
    beforeWrite = () => {
      sqlite.exec(meanwhile)
      then = everyone()
    }
    const { code, said } = await run(`${DB} ${id} ${request} --apply`)
    expect(code).toBe(2)
    expect(said).toContain('Nothing written')
    expect(said).not.toContain('Written to')
    expect(everyone()).toEqual(then)
  })

  it('who has a subscription bound while it reads is left as they are, though its clock has moved on since', async () => {
    const id = addPerson({ free: 'family' })
    addSubscription(id, '2026-02-01T00:00:00.000Z')
    let clock = NOW
    // Bound just after the subscriptions were read, and dated before the reads were over.
    const boundMeanwhile = (
      command: string,
      args: string[],
    ) => {
      const answer = exec(command, args)
      if (/^SELECT\b.*\bapple_subscriptions\b/is.test(args[args.length - 1])) {
        sqlite.exec("UPDATE apple_subscriptions SET bound_at = '2027-05-01T10:00:01.000Z'")
        clock = new Date('2027-05-01T10:01:00.000Z')
      }
      return answer
    }
    const { code, said } = await run(`${DB} ${id} --remove --apply`, boundMeanwhile, () => clock)
    expect(code).toBe(2)
    expect(said).toContain('Nothing written')
    expect(markOf(id)).toEqual({ free_reason: 'family', not_entitled_since: null })
  })

  it('who has a subscription stamped after the first read and stored after the last is left as they are', async () => {
    const id = addPerson({ free: 'family' })
    addSubscription(id, '2026-02-01T00:00:00.000Z')
    let clock = NOW
    // The person is read at 10:00 and the subscriptions at 10:01; the binding began in between and landed at the end.
    const boundSlowly = (
      command: string,
      args: string[],
    ) => {
      const answer = exec(command, args)
      const sql = args[args.length - 1]
      if (/^SELECT\b.*\bapple_subscriptions\b/is.test(sql)) {
        sqlite.exec("UPDATE apple_subscriptions SET bound_at = '2027-05-01T10:00:30.000Z'")
      } else if (/^SELECT\b/i.test(sql)) {
        clock = new Date('2027-05-01T10:01:00.000Z')
      }
      return answer
    }
    const { code, said } = await run(`${DB} ${id} --remove --apply`, boundSlowly, () => clock)
    expect(code).toBe(2)
    expect(said).toContain('Nothing written')
    expect(markOf(id)).toEqual({ free_reason: 'family', not_entitled_since: null })
  })
})

describe('arguments', () => {
  it.each([
    ['no reason and no --remove', `${DB} 1 --apply`],
    ['--reason with nothing after it', `${DB} 1 --apply --reason`],
    ['a flag where the reason goes', `${DB} 1 --reason --apply`],
    ['a reason and --remove together', `${DB} 1 --reason family --remove`],
    ['two reasons', `${DB} 1 --reason family --reason friend`],
    ['a reason that is an address', `${DB} 1 --reason someone@example.com`],
    ['a reason with a quote', `${DB} 1 --reason it's`],
    ['a misspelt flag', `${DB} 1 --reason family --aply`],
    ['no person', `${DB} --reason family`],
    ['a third name', `${DB} 1 2 --reason family`],
    ['the owner form of a number', `${DB} u1 --reason family`],
    ['a number with a zero in front', `${DB} 01 --reason family`],
    ['zero', `${DB} 0 --reason family`],
    ['an address for a person', `${DB} someone@example.com --reason family`],
    ['a number too large to hold', `${DB} 9007199254740993 --reason family`],
  ])('refuses %s before reading anything', async (_what, args) => {
    addPerson({})
    const { code, said } = await run(args)
    expect(code).toBe(2)
    expect(said).toContain('Usage: npm run entitlement:free')
    expect(events.some((e) => e.startsWith('sql: '))).toBe(false)
  })
})

describe('a database that does not answer', () => {
  it('says what wrangler said and writes nothing', async () => {
    const down = () => {
      throw Object.assign(new Error('Command failed: npx ...'), { stdout: '', stderr: 'no such database' })
    }
    const { code, said } = await run(`${DB} 1 --reason family --apply`, down)
    expect(code).toBe(2)
    expect(said).toBe(`err: Could not read ${DB}: no such database`)
  })

  it('refuses to take a mark back when the subscriptions cannot be read', async () => {
    const id = addPerson({ free: 'family' })
    sqlite.exec('DROP TABLE apple_subscriptions')
    const { code, said } = await run(`${DB} ${id} --remove --apply`)
    expect(code).toBe(2)
    expect(said).toContain('no such table: apple_subscriptions')
    expect(markOf(id).free_reason).toBe('family')
  })

  it('does not claim that a write which failed was not made', async () => {
    const id = addPerson({})
    const failing = (
      command: string,
      args: string[],
    ) => {
      const out = exec(command, args)
      if (isWrite(args[args.length - 1])) throw Object.assign(new Error('x'), { stderr: 'connection lost' })
      return out
    }
    const { code, said } = await run(`${DB} ${id} --reason family --apply`, failing)
    expect(code).toBe(2)
    expect(said).toContain('connection lost')
    expect(said).toContain('Run this again without --apply to see whether it was made.')
    expect(said).not.toContain('Nothing written')
  })
})
