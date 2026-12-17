// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import {
  KEEP_MINUTES,
  LANE_TOTAL_PER_MINUTE,
  NOTICES_PER_MINUTE,
  NOTICES_TOTAL_PER_MINUTE,
  NOTICE_ASKS_PER_MINUTE,
  NOTICE_ASKS_TOTAL_PER_MINUTE,
  PER_KEY_PER_MINUTE,
  STORE_CLAIMS_PER_MINUTE,
  addressBlock,
  addressKey,
  admitAndRun,
  admittedOnly,
  minuteOf,
  noticeLane,
  personKey,
  type Lane,
} from './rateCounter'

// Made at run time, so nothing key-shaped is written into the repo.
const SECRET = ['rate', 'key', 'for', 'tests'].join('-')
/** A fixed moment 20 seconds into a minute, so nothing depends on today's date. */
const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))

let sqlite: DatabaseSync
let db: D1Database

beforeEach(() => {
  sqlite = migratedDatabase()
  sqlite.exec('CREATE TABLE ran (n INTEGER)')
  db = sqliteD1(sqlite)
})

const rows = () => sqlite.prepare('SELECT bucket, who, minute, n FROM sign_in_attempts ORDER BY bucket, who').all()

/** What the start would write once let in; here a row in a table of the test's own, so each run can be counted. */
const ran = () => (sqlite.prepare('SELECT COUNT(*) AS n FROM ran').get() as { n: number }).n
const admitted = () => db.prepare('INSERT INTO ran (n) SELECT 1 WHERE changes() = 1 RETURNING n')

async function start(
  who: string,
  lane: Lane = 'start:new',
  now = NOW,
): Promise<number> {
  try {
    await admitAndRun(db, lane, who, now, admitted())
    return 200
  } catch (error) {
    return (error as { status: number }).status
  }
}

const requestFrom = (address?: string) =>
  new Request(
    'https://keel.example/api/auth/start',
    address === undefined ? {} : { headers: { 'CF-Connecting-IP': address } },
  )

describe('the block an address is counted under', () => {
  it('is the address itself for IPv4, and the IPv4 address inside an IPv6 one', () => {
    expect(addressBlock('203.0.113.7')).toBe('v4:203.0.113.7')
    expect(addressBlock(' 198.51.100.255 ')).toBe('v4:198.51.100.255')
    expect(addressBlock('::ffff:203.0.113.7')).toBe('v4:203.0.113.7')
    expect(addressBlock('::FFFF:cb00:7107')).toBe('v4:203.0.113.7')
  })

  it('is the /64 for IPv6, however the address is written', () => {
    const block = 'v6:2001:db8:a:b'
    for (const address of [
      '2001:db8:a:b::1',
      '2001:0db8:000a:000b:ffff:ffff:ffff:fffe',
      '2001:DB8:A:B:1:2:3:4',
      '2001:db8:a:b:0:0:0:0',
      '2001:db8:a:b::',
      '2001:db8:a:b::1%eth0',
      '2001:db8:a:b:c:d:192.0.2.1',
    ]) {
      expect(addressBlock(address), address).toBe(block)
    }
    expect(addressBlock('2001:db8:a:c::1')).toBe('v6:2001:db8:a:c')
    expect(addressBlock('::1')).toBe('v6:0:0:0:0')
    expect(addressBlock('2001:db8::')).toBe('v6:2001:db8:0:0')
  })

  it('is nothing for text that is not an address', () => {
    for (const text of [
      '',
      'keel.example',
      '256.0.0.1',
      '1.2.3',
      '01.2.3.4',
      '2001:db8::a::1',
      '2001:db8:a:b:c:d:e:f:1',
      '2001:db8:a:b:c:d:e',
      '12345::1',
      '2001:db8:a:b:c:d:300.1.1.1',
      'g::1',
    ]) {
      expect(addressBlock(text), text).toBeNull()
    }
  })
})

describe('the key a start is counted under', () => {
  it('is the same for every address in one IPv6 /64, and different for the next /64', async () => {
    const a = await addressKey(requestFrom('2001:db8:a:b::1'), SECRET)
    expect(await addressKey(requestFrom('2001:db8:a:b:ffff:ffff:ffff:ffff'), SECRET)).toBe(a)
    expect(await addressKey(requestFrom('2001:db8:a:c::1'), SECRET)).not.toBe(a)
  })

  it('is a keyed hash that holds no part of the address and changes with the key', async () => {
    const key = await addressKey(requestFrom('203.0.113.7'), SECRET)
    expect(key).toMatch(/^[0-9a-f]{32}$/)
    expect(key).not.toContain('203')
    expect(await addressKey(requestFrom('203.0.113.7'), `${SECRET}-other`)).not.toBe(key)
  })

  it('is one shared key, never none, when the address is missing or unreadable', async () => {
    const missing = await addressKey(requestFrom(), SECRET)
    expect(missing).toMatch(/^[0-9a-f]{32}$/)
    expect(await addressKey(requestFrom('not an address'), SECRET)).toBe(missing)
    expect(await addressKey(requestFrom(''), SECRET)).toBe(missing)
    expect(await addressKey(requestFrom('203.0.113.7'), SECRET)).not.toBe(missing)
  })
})

describe('the lanes of the App Store’s notices', () => {
  it.each([
    ['apple-notify', NOTICES_PER_MINUTE, NOTICES_TOTAL_PER_MINUTE],
    ['apple-notify:elsewhere', NOTICES_PER_MINUTE, NOTICES_TOTAL_PER_MINUTE],
    ['apple-ask', NOTICE_ASKS_PER_MINUTE, NOTICE_ASKS_TOTAL_PER_MINUTE],
  ] as const)('%s takes %i a minute from one key and %i from everyone', async (lane, perKey, total) => {
    for (let i = 0; i < perKey; i += 1) expect(await start('a', lane)).toBe(200)
    expect(await start('a', lane)).toBe(429)
    expect(await start('b', lane)).toBe(200)
    sqlite.prepare("UPDATE sign_in_attempts SET n = ? WHERE bucket = ? AND who = '*'").run(total - 1, lane)
    expect(await start('c', lane)).toBe(200)
    expect(await start('d', lane)).toBe(429)
    // Full, it leaves every other lane alone.
    const lanes = [
      'start:new',
      'start:seen',
      'store-claim',
      'apple-notify',
      'apple-notify:elsewhere',
      'apple-ask',
    ] as const
    for (const other of lanes) expect(await start('z', other), other).toBe(other === lane ? 429 : 200)
  })

  it('a notice is counted as Apple’s only when Cloudflare says it came from Apple’s addresses', () => {
    for (const address of ['17.0.0.0', '17.58.1.2', '17.255.255.255', '::ffff:17.1.2.3']) {
      expect(noticeLane(requestFrom(address)), address).toBe('apple-notify')
    }
    for (const address of ['16.255.255.255', '18.0.0.0', '117.1.2.3', '170.1.2.3', '1.17.2.3', '17::1', '17.1.2', '']) {
      expect(noticeLane(requestFrom(address)), address).toBe('apple-notify:elsewhere')
    }
    expect(noticeLane(requestFrom())).toBe('apple-notify:elsewhere')
    for (const name of ['x-forwarded-for', 'x-real-ip', 'true-client-ip', 'forwarded', 'cf-connecting-ipv6']) {
      const headers = { 'cf-connecting-ip': '203.0.113.7', [name]: '17.58.1.2' }
      expect(noticeLane(new Request('https://keel.example/', { headers })), name).toBe('apple-notify:elsewhere')
    }
  })
})

describe('the store lane', () => {
  it(`takes ${STORE_CLAIMS_PER_MINUTE} a minute from one person, then 429, and keeps away from the start lanes`, async () => {
    const ana = personKey(1)
    for (let i = 0; i < STORE_CLAIMS_PER_MINUTE; i += 1) expect(await start(ana, 'store-claim')).toBe(200)
    expect(await start(ana, 'store-claim')).toBe(429)
    expect(await start(personKey(2), 'store-claim')).toBe(200)
    expect(await start(ana, 'start:seen')).toBe(200)
    expect(ran()).toBe(STORE_CLAIMS_PER_MINUTE + 2)
  })

  it('has no total: many people at once are each held only to their own count', async () => {
    const statuses: number[] = []
    for (let i = 0; i < LANE_TOTAL_PER_MINUTE + 50; i += 1) statuses.push(await start(personKey(i), 'store-claim'))
    expect(statuses.every((status) => status === 200)).toBe(true)
  })

  it('lets a caller with nothing to write see whether it was let in, and writes only the counts', async () => {
    const who = personKey(7)
    for (let i = 0; i < STORE_CLAIMS_PER_MINUTE; i += 1)
      await admitAndRun(db, 'store-claim', who, NOW, admittedOnly(db))
    const before = rows()
    const refused = await admitAndRun(db, 'store-claim', who, NOW, admittedOnly(db)).catch((error: unknown) => error)
    expect(refused).toMatchObject({ status: 429 })
    expect(rows()).toEqual(before)
    expect(before).toContainEqual({ bucket: 'store-claim', who, minute: minuteOf(NOW), n: STORE_CLAIMS_PER_MINUTE })
  })
})

describe('admitting a start', () => {
  it(`takes ${PER_KEY_PER_MINUTE} a minute from one key, then answers 429 until the next minute`, async () => {
    for (let i = 0; i < PER_KEY_PER_MINUTE; i += 1) expect(await start('a')).toBe(200)
    const refused = await admitAndRun(db, 'start:new', 'a', NOW, admitted()).catch((error: unknown) => error)
    expect(refused).toMatchObject({ status: 429, headers: { 'Retry-After': '40' } })
    expect(await start('b')).toBe(200)
    expect(await start('a', 'start:new', new Date(NOW.getTime() + 40_000))).toBe(200)
  })

  it('writes nothing when it refuses, and runs the start’s own write only when it lets it in', async () => {
    for (let i = 0; i < PER_KEY_PER_MINUTE; i += 1) await start('a')
    expect(ran()).toBe(PER_KEY_PER_MINUTE)
    const before = rows()
    for (let i = 0; i < 5; i += 1) expect(await start('a')).toBe(429)
    expect(rows()).toEqual(before)
    expect(ran()).toBe(PER_KEY_PER_MINUTE)
  })

  it('counts no key when the lane is full, so a refused start leaves no trace', async () => {
    sqlite
      .prepare("INSERT INTO sign_in_attempts VALUES ('start:new', '*', ?, ?)")
      .run(minuteOf(NOW), LANE_TOTAL_PER_MINUTE)
    sqlite.prepare("INSERT INTO sign_in_attempts VALUES ('start:new', 'a', ?, 3)").run(minuteOf(NOW))
    const before = rows()
    expect(await start('a')).toBe(429)
    expect(await start('b')).toBe(429)
    expect(rows()).toEqual(before)
    expect(ran()).toBe(0)
  })

  it(`lets exactly ${PER_KEY_PER_MINUTE} in from one key when fifty arrive at once`, async () => {
    const statuses = await Promise.all(Array.from({ length: 50 }, () => start('a')))
    expect(statuses.filter((status) => status === 200)).toHaveLength(PER_KEY_PER_MINUTE)
    expect(statuses.filter((status) => status === 429)).toHaveLength(50 - PER_KEY_PER_MINUTE)
    expect(ran()).toBe(PER_KEY_PER_MINUTE)
    expect(rows()).toEqual([
      { bucket: 'start:new', who: '*', minute: minuteOf(NOW), n: PER_KEY_PER_MINUTE },
      { bucket: 'start:new', who: 'a', minute: minuteOf(NOW), n: PER_KEY_PER_MINUTE },
    ])
  })

  it('lets exactly the rest of the lane in when fifty keys arrive at once', async () => {
    sqlite
      .prepare("INSERT INTO sign_in_attempts VALUES ('start:new', '*', ?, ?)")
      .run(minuteOf(NOW), LANE_TOTAL_PER_MINUTE - 7)
    const statuses = await Promise.all(Array.from({ length: 50 }, (_, i) => start(`key-${i}`)))
    expect(statuses.filter((status) => status === 200)).toHaveLength(7)
    expect(ran()).toBe(7)
    expect(rows()).toHaveLength(8)
    expect(rows()[0]).toEqual({ bucket: 'start:new', who: '*', minute: minuteOf(NOW), n: LANE_TOTAL_PER_MINUTE })
  })

  it(`stops a flood from many keys at the lane's total of ${LANE_TOTAL_PER_MINUTE}, with 429 and never 503`, async () => {
    const statuses: number[] = []
    for (let i = 0; i < LANE_TOTAL_PER_MINUTE + 50; i += 1) statuses.push(await start(`key-${i}`))
    expect(statuses.filter((status) => status === 200)).toHaveLength(LANE_TOTAL_PER_MINUTE)
    expect(statuses.slice(LANE_TOTAL_PER_MINUTE).every((status) => status === 429)).toBe(true)
    expect(rows().filter((row) => (row as { who: string }).who === '*')).toEqual([
      { bucket: 'start:new', who: '*', minute: minuteOf(NOW), n: LANE_TOTAL_PER_MINUTE },
    ])
  })

  it('keeps the lanes apart: a full new lane leaves the seen lane open', async () => {
    for (let i = 0; i < LANE_TOTAL_PER_MINUTE; i += 1) await start(`key-${i}`)
    expect(await start('someone')).toBe(429)
    expect(await start('someone', 'start:seen')).toBe(200)
  })

  it('deletes counts older than an hour on the first start of a minute, and only then', async () => {
    const old = minuteOf(NOW) - KEEP_MINUTES - 1
    const kept = minuteOf(NOW) - KEEP_MINUTES
    sqlite
      .prepare("INSERT INTO sign_in_attempts VALUES ('start:new', '*', ?, 3), ('start:seen', 'x', ?, 1)")
      .run(old, kept)

    expect(await admitAndRun(db, 'start:new', 'a', NOW, admitted())).toEqual({ firstThisMinute: true })
    expect(sqlite.prepare('SELECT minute FROM sign_in_attempts WHERE minute < ?').all(minuteOf(NOW))).toEqual([
      { minute: kept },
    ])

    sqlite.prepare("INSERT INTO sign_in_attempts VALUES ('start:new', '*', ?, 3)").run(old)
    expect(await admitAndRun(db, 'start:new', 'a', NOW, admitted())).toEqual({ firstThisMinute: false })
    expect(sqlite.prepare('SELECT minute FROM sign_in_attempts WHERE minute = ?').all(old)).toEqual([{ minute: old }])
  })
})
