// @vitest-environment node
/**
 * A device is told things only while the session it was saved in lasts. Browsers sign in, save their device, come back
 * and leave through the real middleware and the real migrations; `told` is who the capture Worker would send to.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import { createD1PushRepository } from '#functions/_shared/adapters/d1PushRepository.ts'
import { SESSION_LIFETIME_MS, endAllSessions, readSession, type Surface } from '#functions/_shared/auth/sessions.ts'
import { clearEndedSignIns } from '#functions/_shared/endedSignIns.ts'
import { OWNER, createExpenseWorld, type Handler } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { MAX_PUSH_DEVICES } from '#src/domain/ports/pushRepository.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getStatus } from '../access/status'
import { onRequestPost as signInRoute } from '../auth/dev'
import { onRequestPost as signOutRoute } from '../auth/sign-out'
import { onRequestPost as everywhereRoute } from '../auth/sign-out-everywhere'
import { onRequestGet as list, onRequestPut as save } from './index'

const HOST = 'localhost'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const COMPUTER_LIMIT = 7 * DAY + HOUR
const PHONE_LIMIT = 61 * DAY
const START = new Date('2027-03-01T09:00:00.000Z')
const ANA = 'ana@example.com'
const BEN = 'ben@example.com'

/** One browser: the cookie it holds and the address its push service gave it. */
interface Browser {
  name: string
  token?: string
  /** The id of its device, which the page remembers and names when it signs in. */
  remembers?: string
}

/** Whether the pages were loaded before they could name their devices, so the server has only the cookie to go by. */
let older = false

let sqlite: DatabaseSync
let env: Env

beforeEach(() => {
  older = false
  vi.useFakeTimers({ toFake: ['Date'], now: START })
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  sqlite = migratedDatabase()
  env = {
    ...createExpenseWorld(sqlite, sqliteD1(sqlite, newStats())).env,
    SESSION_HOSTS: HOST,
    AUTH_DEV_SIGN_IN: '1',
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const at = (ms: number) => vi.setSystemTime(START.getTime() + ms)

function ask(
  browser: Browser,
  handler: Handler,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<Response> {
  return invokeAsSession(handler, env, {
    host: HOST,
    path,
    method,
    token: browser.token ?? null,
    headers: { 'sec-fetch-site': 'same-origin' },
    ...(body === undefined ? {} : { body }),
  })
}

/** The devices a page names: the one it remembers, or that it has none. */
const namedBy = ({ remembers }: Browser) => ({ pushDevices: remembers === undefined ? [] : [remembers] })

/** Signs in and keeps the new cookie, sending the one it had, as a browser does. Answers the owner key. */
async function signIn(
  browser: Browser,
  email = ANA,
  surface: Surface = 'computer',
): Promise<string> {
  const response = await ask(browser, signInRoute, '/api/auth/dev', 'POST', {
    email,
    surface,
    ...(older ? {} : namedBy(browser)),
  })
  expect(response.status).toBe(200)
  browser.token = /keel_session=([^;]+)/.exec(response.headers.getSetCookie().join('\n'))?.[1] as string
  // Saving a device is a write, which takes a person who has a ledger and may write.
  sqlite.exec("UPDATE users SET free_reason = 'founding', welcomed_at = created_at")
  return (await response.json<{ account: string }>()).account
}

const device = (name: string) => ({
  endpoint: `https://web.push.apple.com/${name}`,
  keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'a'.repeat(22) },
  label: name,
  timeZone: 'Europe/Madrid',
})

async function saveDevice(
  browser: Browser,
  name = browser.name,
): Promise<string> {
  const response = await ask(browser, save, '/api/push-subscriptions', 'PUT', device(name))
  expect(response.status).toBe(200)
  const { id } = await response.json<{ id: string }>()
  if (name === browser.name) browser.remembers = id
  return id
}

async function signedInWithDevice(
  name: string,
  surface: Surface = 'computer',
  email = ANA,
): Promise<{ browser: Browser; owner: string; id: string }> {
  const browser: Browser = { name }
  const owner = await signIn(browser, email, surface)
  return { browser, owner, id: await saveDevice(browser) }
}

const open = async (browser: Browser) => (await ask(browser, getStatus, '/api/access/status')).status

/** The devices a notification sent now would go to. */
const told = async (owner: string) =>
  (await createD1PushRepository(env).listTargets(owner, new Date().toISOString())).map((t) =>
    t.endpoint.slice(t.endpoint.lastIndexOf('/') + 1),
  )

const listed = async (browser: Browser) =>
  (await (await ask(browser, list, '/api/push-subscriptions')).json<{ devices: Array<{ label: string }> }>()).devices
    .map((d) => d.label)
    .sort()

const tables = () => ({
  sessions: sqlite.prepare('SELECT * FROM sessions ORDER BY token_hash').all(),
  devices: sqlite.prepare('SELECT * FROM push_subscriptions ORDER BY id').all(),
})

describe('a session that runs out', () => {
  it.each([
    ['computer', COMPUTER_LIMIT, 7 * DAY],
    ['web', PHONE_LIMIT, 60 * DAY],
    ['ios', PHONE_LIMIT, 60 * DAY],
  ] as const)(
    'on %s is told things to the last millisecond and nothing from the limit on',
    async (surface, limit, days) => {
      const { owner } = await signedInWithDevice('one', surface)
      for (const ms of [0, days, limit - 1]) {
        at(ms)
        expect(await told(owner), String(ms)).toEqual(['one'])
      }
      for (const ms of [limit, limit + 1, limit + 300 * DAY]) {
        at(ms)
        expect(await told(owner), String(ms)).toEqual([])
      }
    },
  )

  it('agrees with what a request is told, on each side of the limit', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    at(COMPUTER_LIMIT - 1)
    expect(await told(owner)).toEqual(['laptop'])
    const untouched = tables()
    expect((await readSession(env.DB, browser.token as string, new Date(START.getTime() + COMPUTER_LIMIT))).kind).toBe(
      'unknown',
    )
    expect(tables()).toEqual(untouched)
    at(COMPUTER_LIMIT)
    expect(await told(owner)).toEqual([])
  })

  it('leaves a device whose session is nowhere to be found over, not free of one', async () => {
    const { owner } = await signedInWithDevice('laptop')
    sqlite.prepare('DELETE FROM sessions').run()
    expect(await told(owner)).toEqual([])
  })

  it('counts from the last use, so a computer opened on day 6 goes on', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    at(6 * DAY)
    expect(await open(browser)).toBe(200)
    at(6 * DAY + COMPUTER_LIMIT - 1)
    expect(await told(owner)).toEqual(['laptop'])
    at(6 * DAY + COMPUTER_LIMIT)
    expect(await told(owner)).toEqual([])
  })

  it('is not put off by working out whom to tell, however often', async () => {
    const { owner } = await signedInWithDevice('laptop')
    const before = tables()
    for (let day = 1; day <= 7; day++) {
      at(day * DAY)
      expect(await told(owner)).toEqual(['laptop'])
    }
    expect(tables()).toEqual(before)
    at(COMPUTER_LIMIT)
    expect(await told(owner)).toEqual([])
  })

  it('stops a computer and not the person’s phone or their other browser there', async () => {
    const { owner } = await signedInWithDevice('laptop-a')
    const other = await signedInWithDevice('laptop-b')
    await signedInWithDevice('phone', 'web')
    at(5 * DAY)
    expect(await open(other.browser)).toBe(200)
    at(COMPUTER_LIMIT)
    expect((await told(owner)).sort()).toEqual(['laptop-b', 'phone'])
    expect(await listed(other.browser)).toEqual(['laptop-b', 'phone'])
  })

  it('is over when its date cannot be read', async () => {
    const { owner } = await signedInWithDevice('laptop')
    sqlite.exec("UPDATE sessions SET idle_expires_at = 'soon'")
    expect(await told(owner)).toEqual([])
  })
})

describe('a session ended on purpose', () => {
  it('stops its device when signing out did not name it, and no other', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    await signedInWithDevice('phone', 'web')
    expect((await ask(browser, signOutRoute, '/api/auth/sign-out', 'POST', {})).status).toBe(200)
    expect(await told(owner)).toEqual(['phone'])
  })

  it('stops every device when it was everywhere, and one saved a moment too late', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    const phone = await signedInWithDevice('phone', 'web')
    const late = sqlite.prepare('SELECT * FROM push_subscriptions WHERE id = ?').get(phone.id) as Record<string, string>
    expect((await ask(browser, everywhereRoute, '/api/auth/sign-out-everywhere', 'POST')).status).toBe(200)
    expect(tables().devices).toEqual([])
    await createD1PushRepository(env).saveSubscription({
      id: 'late',
      owner,
      endpoint: late.endpoint as string,
      p256dh: late.p256dh as string,
      auth: late.auth as string,
      label: 'phone',
      createdAt: START.toISOString(),
      sessionHash: late.session_hash as string,
    })
    expect(tables().devices).toHaveLength(1)
    expect(await told(owner)).toEqual([])
  })

  it('stops devices when the operator ends the person’s sessions', async () => {
    const { owner } = await signedInWithDevice('phone', 'web')
    await endAllSessions(env.DB, Number(owner.slice(1)), 'removed').run()
    expect(await told(owner)).toEqual([])
  })
})

describe.each([
  ['names its devices', false],
  ['was loaded before it could name them', true],
])('signing in again in the same browser, from a page that %s', (_page, isOlder) => {
  beforeEach(() => void (older = isOlder))

  it.each([
    ['while the old session is live', DAY],
    ['after it ran out', 20 * DAY],
  ])('%s, the device goes on without being saved again, for as long as the new one', async (_when, ms) => {
    const { browser, owner, id } = await signedInWithDevice('laptop')
    at(ms)
    await signIn(browser)
    expect(await told(owner)).toEqual(['laptop'])
    expect(tables().devices).toMatchObject([{ id }])
    expect(await listed(browser)).toEqual(['laptop'])
    at(ms + COMPUTER_LIMIT)
    expect(await told(owner)).toEqual([])
  })

  it('after the server had already been asked, and had said that the old one ran out', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    at(20 * DAY)
    expect(await open(browser)).toBe(401)
    await signIn(browser)
    expect(await told(owner)).toEqual(['laptop'])
  })

  it('on a phone used every month, when the year a session may last is up', async () => {
    const { browser, owner } = await signedInWithDevice('phone', 'web')
    for (let day = 30; day < 365; day += 30) {
      at(day * DAY)
      expect(await open(browser)).toBe(200)
      expect(await told(owner)).toEqual(['phone'])
    }
    at(SESSION_LIFETIME_MS)
    expect(await told(owner)).toEqual([])
    await signIn(browser, ANA, 'web')
    expect(await told(owner)).toEqual(['phone'])
  })

  it('as someone else, tells the first person nothing more there, and leaves their phone alone', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    await signedInWithDevice('phone', 'web')
    const ben = await signIn(browser, BEN)
    expect(ben).not.toBe(owner)
    expect(await told(owner)).toEqual(['phone'])
    expect(await told(ben)).toEqual([])
    await saveDevice(browser)
    expect(await told(ben)).toEqual(['laptop'])
  })

  describe('when the answer to the last sign-in never arrived', () => {
    /** The server makes the session and the browser hears nothing, so it still holds the cookie it had. */
    async function signInUnheard(
      browser: Browser,
      surface: Surface,
    ): Promise<void> {
      const { token } = browser
      await signIn(browser, ANA, surface)
      browser.token = token as string
    }

    it('trying again takes up the device, and a phone used every day never goes quiet', async () => {
      const { browser, owner, id } = await signedInWithDevice('phone', 'web')
      at(10 * DAY)
      await signInUnheard(browser, 'web')
      await signInUnheard(browser, 'web')
      await signIn(browser, ANA, 'web')
      for (let day = 10; day <= 80; day++) {
        at(day * DAY)
        expect(await open(browser)).toBe(200)
        expect(await told(owner), `day ${day}`).toEqual(['phone'])
      }
      expect(tables().devices).toMatchObject([{ id }])
    })

    it('after the old session ran out and its row is gone, trying again takes up the device too', async () => {
      const { browser, owner } = await signedInWithDevice('laptop')
      at(20 * DAY)
      expect(await open(browser)).toBe(401)
      await signInUnheard(browser, 'computer')
      await signIn(browser)
      at(26 * DAY)
      expect(await open(browser)).toBe(200)
      at(30 * DAY)
      expect(await told(owner)).toEqual(['laptop'])
    })

    it('and someone else signs in next, the first person is told nothing more there', async () => {
      const { browser, owner } = await signedInWithDevice('laptop')
      await signedInWithDevice('phone', 'web')
      at(DAY)
      await signInUnheard(browser, 'computer')
      const ben = await signIn(browser, BEN)
      expect(await told(owner)).toEqual(['phone'])
      expect(await told(ben)).toEqual([])
    })
  })

  it('works when the devices cannot be carried over', async () => {
    const { browser } = await signedInWithDevice('laptop')
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    sqlite.exec('DROP INDEX idx_push_subscriptions_session')
    sqlite.exec('ALTER TABLE push_subscriptions DROP COLUMN session_hash')
    await signIn(browser)
    expect(await open(browser)).toBe(200)
    expect(said).toHaveBeenCalledOnce()
    expect(JSON.stringify(said.mock.calls)).not.toMatch(/ana|[0-9a-f]{64}/)
  })
})

describe('signing in without the old cookie', () => {
  it('takes up the device the page names', async () => {
    const { browser, owner, id } = await signedInWithDevice('laptop')
    at(COMPUTER_LIMIT)
    delete browser.token
    await signIn(browser)
    expect(await told(owner)).toEqual(['laptop'])
    expect(tables().devices).toMatchObject([{ id }])
  })

  it('from an older page, the device is off in the list until it is saved again', async () => {
    const { browser, owner, id } = await signedInWithDevice('laptop')
    at(COMPUTER_LIMIT)
    delete browser.token
    older = true
    await signIn(browser)
    expect(await told(owner)).toEqual([])
    expect(await listed(browser)).toEqual([])
    expect(await saveDevice(browser)).toBe(id)
    expect(await told(owner)).toEqual(['laptop'])
    expect(await listed(browser)).toEqual(['laptop'])
  })
})

/** Safari on a Mac gives the app it adds to the Dock a copy of its cookies, and from then on the two are separate. */
describe('two browsers that hold the same cookie', () => {
  const MACS = (['computer', 'web'] as const).flatMap((surface) =>
    (['dock', 'safari'] as const).flatMap((first) =>
      [false, true].map((both) => ({ surface, first, both, devices: both ? 'both' : 'the Dock app' })),
    ),
  )

  it.each(MACS)(
    '$surface, notifications on in $devices: $first signs in first and neither quiets the other',
    async ({ surface, first, both }) => {
      const { browser: dock, owner } = await signedInWithDevice('dock', surface)
      const safari: Browser = { name: 'safari', token: dock.token as string }
      if (both) await saveDevice(safari)
      const limit = surface === 'computer' ? COMPUTER_LIMIT : PHONE_LIMIT
      const order = first === 'dock' ? [dock, safari] : [safari, dock]
      for (const [i, browser] of order.entries()) {
        at(limit + i * DAY)
        await signIn(browser, ANA, surface)
        expect(await open(browser)).toBe(200)
      }
      expect((await told(owner)).sort()).toEqual(both ? ['dock', 'safari'] : ['dock'])

      // Only the Dock app is used from here on, until Safari's own sign-in has long run out.
      for (let ms = limit + DAY; ms <= 2 * limit + 3 * DAY; ms += DAY / 2) {
        at(ms)
        expect(await open(dock)).toBe(200)
        expect(await told(owner), `${ms / DAY} days`).toContain('dock')
      }
      expect(await told(owner)).toEqual(['dock'])
      await signIn(safari, ANA, surface)
      expect((await told(owner)).sort()).toEqual(both ? ['dock', 'safari'] : ['dock'])
    },
  )
})

describe('two sign-ins that finish at once in one browser', () => {
  it.each([
    ['computer', COMPUTER_LIMIT],
    ['web', PHONE_LIMIT],
  ] as const)('on %s, answered in the other order, are put right by the next sign-in', async (surface, limit) => {
    const { browser, owner, id } = await signedInWithDevice('one', surface)
    const [kept, dropped] = [{ ...browser }, { ...browser }]
    await signIn(kept, ANA, surface)
    await signIn(dropped, ANA, surface)
    at(DAY)
    await signIn(kept, ANA, surface)
    for (let ms = DAY; ms <= DAY + 2 * limit; ms += DAY / 2) {
      at(ms)
      expect(await open(kept)).toBe(200)
      expect(await told(owner), `${ms / DAY} days`).toEqual(['one'])
    }
    expect(tables().devices).toMatchObject([{ id }])
  })
})

describe('a page that names a device it may not take up', () => {
  /** Signs Ben in, naming `pushDevices`, and answers all he is told, his cookie aside. */
  async function benNaming(pushDevices?: string[]) {
    const ben: Browser = { name: 'ben' }
    const body = { email: BEN, surface: 'computer', ...(pushDevices ? { pushDevices } : {}) }
    const response = await ask(ben, signInRoute, '/api/auth/dev', 'POST', body)
    const headers = [...response.headers]
      .filter(([name]) => name !== 'server-timing')
      .map(([name, value]) => [name, value.replace(/keel_session=[^;]+/, 'keel_session=…')])
    return { status: response.status, headers, body: await response.text() }
  }

  it('changes nothing and is told nothing, whether the device is someone else’s or nobody’s', async () => {
    const { owner, id } = await signedInWithDevice('laptop')
    const none = await benNaming()
    const { devices } = tables()
    for (const named of [[], [id], [crypto.randomUUID()], [id, crypto.randomUUID()]]) {
      expect(await benNaming(named)).toEqual(none)
      expect(tables().devices).toEqual(devices)
    }
    expect(none.status).toBe(200)
    expect(await told(owner)).toEqual(['laptop'])
  })

  it('takes up her own among those of everyone who used the browser', async () => {
    const { browser, owner, id } = await signedInWithDevice('laptop')
    const other = await signedInWithDevice('bens', 'computer', BEN)
    at(COMPUTER_LIMIT)
    const pushDevices = [crypto.randomUUID(), other.id, id]
    expect((await ask(browser, signInRoute, '/api/auth/dev', 'POST', { email: ANA, pushDevices })).status).toBe(200)
    expect(await told(owner)).toEqual(['laptop'])
    expect(await told(other.owner)).toEqual([])
  })

  it('leaves one saved in no session, which would otherwise end with this one', async () => {
    const { browser, owner, id } = await signedInWithDevice('laptop')
    sqlite.exec('UPDATE push_subscriptions SET session_hash = NULL')
    await signIn(browser)
    expect(tables().devices).toMatchObject([{ id, session_hash: null }])
    at(3 * COMPUTER_LIMIT)
    expect(await told(owner)).toEqual(['laptop'])
  })

  it.each([
    ['not a list', 'x'],
    ['null', null],
    ['not ids', ['x']],
    ['a number', [7]],
    ['too many', Array.from({ length: 11 }, () => crypto.randomUUID())],
  ])('is refused when what it names is %s, and nobody is signed in', async (_what, pushDevices) => {
    const body = { email: ANA, pushDevices }
    expect((await ask({ name: 'x' }, signInRoute, '/api/auth/dev', 'POST', body)).status).toBe(400)
    expect(tables()).toEqual({ sessions: [], devices: [] })
  })
})

describe('the most devices a person may have', () => {
  it('makes room by dropping those signed out, and only then', async () => {
    const { owner } = await signedInWithDevice('old-laptop')
    const phone = await signedInWithDevice('phone', 'web')
    at(COMPUTER_LIMIT)
    for (let i = 2; i < MAX_PUSH_DEVICES; i++) await saveDevice(phone.browser, `d${i}`)
    // Full, and the signed-out computer is still kept for its next sign-in.
    expect(tables().devices).toHaveLength(MAX_PUSH_DEVICES)
    await saveDevice(phone.browser, 'd2')
    expect(tables().devices).toHaveLength(MAX_PUSH_DEVICES)
    await saveDevice(phone.browser, 'one-more')
    const kept = await told(owner)
    expect(kept).toHaveLength(MAX_PUSH_DEVICES)
    expect(kept).toContain('one-more')
    expect(kept).not.toContain('old-laptop')
    const refused = await ask(phone.browser, save, '/api/push-subscriptions', 'PUT', device('too-many'))
    expect(refused.status).toBe(409)
    expect(await told(owner)).toEqual(kept)
  })
})

describe('making room for one person', () => {
  it('leaves the signed-out devices of everyone else', async () => {
    await signedInWithDevice('bens-laptop', 'computer', BEN)
    const phone = await signedInWithDevice('phone', 'web')
    at(COMPUTER_LIMIT)
    for (let i = 1; i < MAX_PUSH_DEVICES; i++) await saveDevice(phone.browser, `d${i}`)
    expect((await ask(phone.browser, save, '/api/push-subscriptions', 'PUT', device('more'))).status).toBe(409)
    expect(tables().devices).toHaveLength(MAX_PUSH_DEVICES + 1)
  })
})

describe('a device saved in no session', () => {
  const atOldAddress = (
    body: unknown,
    token = '',
  ) =>
    invokeExpenseApiRoute({
      handler: save,
      repo: createD1ExpenseRepository(env),
      env,
      // Not in SESSION_HOSTS, so Access decides there.
      url: 'http://127.0.0.1/api/push-subscriptions',
      method: 'PUT',
      email: OWNER,
      host: 'as-given',
      extraHeaders: { cookie: `__Host-keel_session=${token}; keel_session=${token}` },
      body,
    })

  it('at the old address is told things for ever, whatever cookie it sends and whatever sessions end', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    expect((await atOldAddress(device('old-address'), browser.token)).status).toBe(200)
    expect(sqlite.prepare('SELECT session_hash FROM push_subscriptions WHERE owner = ?').all(OWNER)).toEqual([
      { session_hash: null },
    ])
    await ask(browser, everywhereRoute, '/api/auth/sign-out-everywhere', 'POST')
    at(3 * 365 * DAY)
    expect(await told(owner)).toEqual([])
    expect(await told(OWNER)).toEqual(['old-address'])
  })

  it('is never dropped to make room', async () => {
    for (let i = 0; i < MAX_PUSH_DEVICES; i++) expect((await atOldAddress(device(`d${i}`))).status).toBe(200)
    const before = tables()
    expect((await atOldAddress(device('more'))).status).toBe(409)
    expect(tables()).toEqual(before)
  })
})

describe('the daily clean-up', () => {
  const KEEP = 30 * DAY
  const sweep = () => clearEndedSignIns(env.DB)

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it.each([
    ['that names its devices', false],
    ['that cannot name them', true],
  ])('leaves a device for a page %s to take up again until its 30 days are over', async (_what, isOlder) => {
    older = isOlder
    const { browser, owner, id } = await signedInWithDevice('laptop')
    at(COMPUTER_LIMIT + KEEP - 1)
    expect(await open(browser)).toBe(401)
    await sweep()
    await signIn(browser)
    await sweep()
    expect(await told(owner)).toEqual(['laptop'])
    expect(tables().devices).toMatchObject([{ id }])
  })

  it('after the 30 days, leaves a page that names a device that is gone signed in, and able to save it again', async () => {
    const { browser, owner } = await signedInWithDevice('laptop')
    at(COMPUTER_LIMIT + KEEP)
    await sweep()
    expect(tables().devices).toEqual([])
    await signIn(browser)
    expect(await listed(browser)).toEqual([])
    await saveDevice(browser)
    await sweep()
    expect(await told(owner)).toEqual(['laptop'])
  })

  it('deletes for a Dock app and Safari on one Mac only the one that did not come back', async () => {
    const { browser: safari, owner } = await signedInWithDevice('safari')
    // The Dock app starts with a copy of Safari's cookie and saves a device of its own in the same session.
    const dock: Browser = { name: 'dock', ...(safari.token === undefined ? {} : { token: safari.token }) }
    await saveDevice(dock)
    at(COMPUTER_LIMIT + DAY)
    await signIn(safari)
    for (let day = 5; day <= 25; day += 5) {
      at(COMPUTER_LIMIT + day * DAY)
      expect(await open(safari)).toBe(200)
      await sweep()
    }
    expect(tables().devices).toHaveLength(2)

    at(COMPUTER_LIMIT + KEEP)
    await sweep()
    expect(tables().devices).toMatchObject([{ label: 'safari' }])
    expect(await told(owner)).toEqual(['safari'])
  })

  it('keeps the session a lost answer left behind while its device can still be found by it', async () => {
    older = true
    const { browser, owner } = await signedInWithDevice('phone', 'web')
    const old = browser.token as string
    at(DAY)
    await signIn(browser, ANA, 'web')
    browser.token = old
    at(DAY + PHONE_LIMIT + KEEP - 1)
    await sweep()
    await signIn(browser, ANA, 'web')
    expect(await told(owner)).toEqual(['phone'])
  })
})
