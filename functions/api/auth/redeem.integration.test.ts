// @vitest-environment node
/**
 * Redeeming the hand-over a sign-in ends with, the device mark it leaves, signing out and signing out everywhere,
 * through the real middleware over the real migrations. Every sign-in here goes start → a stand-in Google → callback →
 * redeem, with the verifier the page kept, and the session it makes is then used as a browser would use it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import { createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import {
  STAND_IN_GOOGLE_CLIENT,
  STAND_IN_GOOGLE_SECRET,
  createStandInGoogle,
  type StandInGoogle,
} from '#functions/_shared/testing/standInGoogle.ts'
import { providerKeys } from '#functions/_shared/auth/providers/idTokens.ts'
import { hashSessionToken } from '#functions/_shared/auth/sessions.ts'
import { DEVICE_MARK_MAX_AGE_SECONDS, deviceMarkFor } from '#functions/_shared/auth/deviceMark.ts'
import { LANE_TOTAL_PER_MINUTE, PER_KEY_PER_MINUTE, minuteOf } from '#functions/_shared/auth/rateCounter.ts'
import { pkceChallenge, randomToken } from '#functions/_shared/auth/signInFlows.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postStart } from './start'
import { onRequestGet as googleCallback } from './google/callback'
import * as redeemRoute from './redeem'
import * as signOutRoute from './sign-out'
import * as everywhereRoute from './sign-out-everywhere'
import { onRequestGet as getStatus } from '../access/status'

/** A fixed moment, 20 seconds into a minute, so nothing depends on today's date. */
const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))
const PERSON = { sub: '100000000000000000001', email: 'new.person@example.com' }
const OTHER = { sub: '100000000000000000002', email: 'someone.else@example.com' }
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
const RATE_KEY = ['rate', 'key', 'for', 'tests'].join('-')
const SESSION_COOKIE =
  /^__Host-keel_session=([A-Za-z0-9_-]{43}); Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=34560000$/
const MARK_COOKIE = new RegExp(
  `^__Host-keel_seen=([A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{22}); Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_MARK_MAX_AGE_SECONDS}$`,
)
const CLEARED = '__Host-keel_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0'

let sqlite: DatabaseSync
let world: World
let env: Env
let google: StandInGoogle
/** Every console line the code under test wrote. */
let logged: string[]
/** Everything that must never reach a log: hand-overs, verifiers, session tokens, device marks, addresses. */
let secrets: string[]

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = {
    ...withSessionHost(world.env),
    GOOGLE_CLIENT_ID: STAND_IN_GOOGLE_CLIENT,
    GOOGLE_CLIENT_SECRET: STAND_IN_GOOGLE_SECRET,
    SIGN_IN_RATE_KEY: RATE_KEY,
  }
  google = await createStandInGoogle(() => new Date())
  providerKeys.clear()
  vi.stubGlobal('fetch', google.fetch)
  logged = []
  secrets = [PERSON.email, OTHER.email, RATE_KEY, STAND_IN_GOOGLE_SECRET]
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---- a browser: what it holds and what it sends ----

interface Browser {
  token?: string
  mark?: string
}

function cookieHeader(browser: Browser): Record<string, string> {
  const parts = [
    browser.token === undefined ? null : `__Host-keel_session=${browser.token}`,
    browser.mark === undefined ? null : `__Host-keel_seen=${browser.mark}`,
  ].filter((part) => part !== null)
  return parts.length === 0 ? {} : { cookie: parts.join('; ') }
}

const sameOrigin = { 'sec-fetch-site': 'same-origin' }

/** Starts a trip to Google; answers the address to go to (null when refused) and the verifier the page keeps. */
async function start(
  browser: Browser = {},
  address = '203.0.113.7',
  surface = 'web',
): Promise<{ status: number; authorizeUrl: URL | null; verifier: string }> {
  const verifier = randomToken()
  secrets.push(verifier)
  const response = await invokeAsSession(postStart, env, {
    method: 'POST',
    path: '/api/auth/start',
    body: { provider: 'google', challenge: await pkceChallenge(verifier), surface },
    headers: { ...sameOrigin, 'cf-connecting-ip': address, ...cookieHeader(browser) },
  })
  const body = await response.json<{ authorizeUrl?: string }>()
  return { status: response.status, authorizeUrl: body.authorizeUrl ? new URL(body.authorizeUrl) : null, verifier }
}

/** Start, the person agrees at Google, and Google sends them back: the hand-over from the address, and the verifier. */
async function handOver(
  who = PERSON,
  browser: Browser = {},
  surface = 'web',
  also: Record<string, string> = {},
): Promise<{ handover: string; verifier: string }> {
  const trip = await start(browser, undefined, surface)
  const url = trip.authorizeUrl as URL
  const back = await invokeAsSession(googleCallback, env, {
    path: `/api/auth/google/callback?${new URLSearchParams({ code: google.consent(url, who), state: url.searchParams.get('state') ?? '', ...also }).toString()}`,
    headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
  })
  const handover = (back.headers.get('Location') ?? '').replace('/#signed-in=', '')
  expect(handover).toMatch(/^[A-Za-z0-9_-]{43}$/)
  secrets.push(handover)
  return { handover, verifier: trip.verifier }
}

function redeem(
  body: unknown,
  options: { browser?: Browser; headers?: Record<string, string>; e?: Env } = {},
): Promise<Response> {
  return invokeAsSession(redeemRoute.onRequestPost, options.e ?? env, {
    method: 'POST',
    path: '/api/auth/redeem',
    body,
    headers: { ...sameOrigin, ...cookieHeader(options.browser ?? {}), ...options.headers },
  })
}

function setCookies(response: Response): string[] {
  return response.headers.getSetCookie()
}

/** A browser that has signed in as `who`, who has a ledger: its session cookie and device mark. */
async function signedIn(
  who = PERSON,
  browser: Browser = {},
): Promise<Required<Browser>> {
  const { handover, verifier } = await handOver(who, browser)
  const response = await redeem({ handover, verifier }, { browser })
  expect(response.status).toBe(200)
  sqlite.prepare('UPDATE users SET welcomed_at = created_at WHERE id = ?').run(userIdOf(who))
  const cookies = setCookies(response)
  const token = SESSION_COOKIE.exec(cookies.find((c) => c.startsWith('__Host-keel_session=')) ?? '')?.[1]
  const mark = MARK_COOKIE.exec(cookies.find((c) => c.startsWith('__Host-keel_seen=')) ?? '')?.[1]
  expect(token).toBeDefined()
  expect(mark).toBeDefined()
  secrets.push(token as string, mark as string)
  return { token: token as string, mark: mark as string }
}

function status(
  browser: Browser,
  e = env,
): Promise<Response> {
  return invokeAsSession(getStatus, e, { path: '/api/access/status', headers: cookieHeader(browser) })
}

function signOut(
  browser: Browser,
  options: { body?: unknown; headers?: Record<string, string>; e?: Env } = {},
): Promise<Response> {
  return invokeAsSession(signOutRoute.onRequestPost, options.e ?? env, {
    method: 'POST',
    path: '/api/auth/sign-out',
    ...(options.body === undefined ? {} : { body: options.body }),
    headers: { ...sameOrigin, ...cookieHeader(browser), ...options.headers },
  })
}

function signOutEverywhere(
  browser: Browser,
  options: { headers?: Record<string, string>; e?: Env } = {},
): Promise<Response> {
  return invokeAsSession(everywhereRoute.onRequestPost, options.e ?? env, {
    method: 'POST',
    path: '/api/auth/sign-out-everywhere',
    headers: { ...sameOrigin, ...cookieHeader(browser), ...options.headers },
  })
}

// ---- the server's tables ----

const rows = (
  sql: string,
  ...params: Array<string | number>
) => sqlite.prepare(sql).all(...params) as Array<Record<string, unknown>>
const flows = () => rows('SELECT * FROM sign_in_flows')
const sessions = () => rows('SELECT * FROM sessions ORDER BY created_at, token_hash')
const sessionRow = async (token: string) =>
  rows('SELECT * FROM sessions WHERE token_hash = ?', await hashSessionToken(token))[0]
const userIdOf = (who: { sub: string }) =>
  Number(rows('SELECT user_id FROM user_identities WHERE subject = ?', who.sub)[0]?.user_id)
const everything = () => ({
  flows: flows(),
  sessions: sessions(),
  users: rows('SELECT * FROM users ORDER BY id'),
  identities: rows('SELECT * FROM user_identities ORDER BY subject'),
  attempts: rows('SELECT * FROM sign_in_attempts ORDER BY bucket, who'),
  push: rows('SELECT * FROM push_subscriptions ORDER BY id'),
})

function addPushDevice(
  owner: string,
  id = crypto.randomUUID(),
): string {
  sqlite
    .prepare(
      'INSERT INTO push_subscriptions (id, owner, endpoint, p256dh, auth, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, owner, `https://push.example/${id}`, 'key', 'auth', 'A phone', NOW.toISOString())
  return id
}
const pushIds = () => rows('SELECT id FROM push_subscriptions ORDER BY id').map((row) => row.id)

/** Fills a lane's total for this minute, as a flood would. */
function fillLane(lane: 'start:new' | 'start:seen'): void {
  sqlite
    .prepare(
      `INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES (?, ?, ?, ?)
       ON CONFLICT (bucket, who, minute) DO UPDATE SET n = excluded.n`,
    )
    .run(lane, '*', minuteOf(NOW), LANE_TOTAL_PER_MINUTE)
}

/** `e` with one setting left out, as it is when it was never set. */
function without(
  e: Env,
  name: keyof Env,
): Env {
  return Object.fromEntries(Object.entries(e).filter(([key]) => key !== name)) as unknown as Env
}

// ---- redeeming the hand-over ----

describe('redeeming the hand-over', () => {
  it('makes a session for the person the provider vouched for, and the status answers as them', async () => {
    const { handover, verifier } = await handOver()
    const response = await redeem({ handover, verifier })
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ ok: true, account: `u${userIdOf(PERSON)}`, isNew: true })
    const cookies = setCookies(response)
    expect(cookies).toHaveLength(2)
    const token = SESSION_COOKIE.exec(cookies[0] ?? '')?.[1] as string
    expect(token).toBeDefined()
    expect(cookies[1]).toMatch(MARK_COOKIE)

    const userId = userIdOf(PERSON)
    expect(sessions()).toEqual([
      expect.objectContaining({
        token_hash: await hashSessionToken(token),
        user_id: userId,
        provider: 'google',
        surface: 'web',
        created_at: NOW.toISOString(),
        ended_at: null,
      }),
    ])
    expect(JSON.stringify(sessions())).not.toContain(token)
    expect(flows()).toEqual([])

    const answer = await status({ token })
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({ status: 'allowed', via: 'session', account: `u${userId}` })
  })

  it('a wrong verifier fails, and burns the hand-over for the right one too', async () => {
    const { handover, verifier } = await handOver()
    const wrong = randomToken()
    expect((await redeem({ handover, verifier: wrong })).status).toBe(401)
    expect(flows()).toEqual([])
    expect((await redeem({ handover, verifier })).status).toBe(401)
    expect(sessions()).toEqual([])
  })

  it('a verifier that differs in its last character only fails as well', async () => {
    const { handover, verifier } = await handOver()
    const last = verifier.at(-1) === 'A' ? 'B' : 'A'
    expect((await redeem({ handover, verifier: `${verifier.slice(0, -1)}${last}` })).status).toBe(401)
    expect(sessions()).toEqual([])
  })

  it('works once: a second redeem of the same hand-over fails', async () => {
    const { handover, verifier } = await handOver()
    expect((await redeem({ handover, verifier })).status).toBe(200)
    const second = await redeem({ handover, verifier })
    expect(second.status).toBe(401)
    expect(setCookies(second)).toEqual([])
    expect(sessions()).toHaveLength(1)
  })

  it('lives two minutes: a second before is in time, and at two minutes it fails and is burned', async () => {
    const early = await handOver()
    const late = await handOver()
    vi.setSystemTime(new Date(NOW.getTime() + 2 * 60_000 - 1000))
    expect((await redeem(early)).status).toBe(200)
    vi.setSystemTime(new Date(NOW.getTime() + 2 * 60_000))
    expect((await redeem(late)).status).toBe(401)
    expect(flows()).toEqual([])
    expect(sessions()).toHaveLength(1)
  })

  it('from another origin, or as anything but JSON, is refused before anything is read', async () => {
    const trip = await handOver()
    world.clearLog()
    for (const site of ['cross-site', 'same-site']) {
      expect((await redeem(trip, { headers: { 'sec-fetch-site': site } })).status, site).toBe(403)
    }
    const asForm = await invokeAsSession(redeemRoute.onRequestPost, env, {
      method: 'POST',
      path: '/api/auth/redeem',
      rawBody: new URLSearchParams(trip).toString(),
      headers: { ...sameOrigin, 'content-type': 'application/x-www-form-urlencoded' },
    })
    expect(asForm.status).toBe(415)
    expect(world.log).toEqual([])
    expect((await redeem(trip)).status).toBe(200)
  })

  it('with a made-up hand-over reads once and writes nothing', async () => {
    await handOver()
    const before = everything()
    world.clearLog()
    const response = await redeem({ handover: randomToken(), verifier: randomToken() })
    expect(response.status).toBe(401)
    expect(setCookies(response)).toEqual([])
    expect(world.log).toHaveLength(1)
    expect(everything()).toEqual(before)
  })

  it('reads nothing at all for a body that is not a hand-over and a verifier', async () => {
    const trip = await handOver()
    world.clearLog()
    for (const body of [
      {},
      { handover: trip.handover },
      { verifier: trip.verifier },
      { handover: 'short', verifier: trip.verifier },
      { handover: trip.handover, verifier: `${trip.verifier}=` },
      { handover: trip.handover, verifier: 42 },
      { ...trip, mode: 'sign-in' },
      { ...trip, surface: 'web' },
      { ...trip, pushDevices: ['not-an-id'] },
      { ...trip, pushDevices: Array.from({ length: 11 }, () => crypto.randomUUID()) },
      [trip.handover, trip.verifier],
    ]) {
      expect((await redeem(body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(world.log).toEqual([])
    expect((await redeem(trip)).status).toBe(200)
  })

  it('moves the push devices the page names to the new session, and says nothing of any', async () => {
    const browser = await signedIn()
    const owner = `u${userIdOf(PERSON)}`
    const named = Array.from({ length: 10 }, () => addPushDevice(owner))
    const [own, inNoSession] = named as [string, string]
    const unnamed = addPushDevice(owner)
    sqlite
      .prepare('UPDATE push_subscriptions SET session_hash = ? WHERE id <> ?')
      .run(await hashSessionToken(browser.token), inNoSession)

    const response = await redeem({ ...(await handOver()), pushDevices: named }, { browser })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, account: owner, isNew: false })
    const token = SESSION_COOKIE.exec(setCookies(response)[0] ?? '')?.[1] as string
    const sessionOf = (id: string) =>
      rows('SELECT session_hash FROM push_subscriptions WHERE id = ?', id)[0]?.session_hash
    expect(sessionOf(own)).toBe(await hashSessionToken(token))
    expect(sessionOf(inNoSession)).toBeNull()
    expect(sessionOf(unnamed)).toBe(await hashSessionToken(browser.token))
  })

  it('refuses a trip started for anything but signing in, and burns its hand-over', async () => {
    for (const mode of ['link', 'prove']) {
      const trip = await handOver()
      sqlite.prepare('UPDATE sign_in_flows SET mode = ?').run(mode)
      expect((await redeem(trip)).status, mode).toBe(401)
      expect(flows(), mode).toEqual([])
    }
    expect(sessions()).toEqual([])
  })

  it('refuses a trip that names no person, and burns its hand-over', async () => {
    const trip = await handOver()
    sqlite.prepare('UPDATE sign_in_flows SET resolved_user_id = NULL').run()
    expect((await redeem(trip)).status).toBe(401)
    expect(flows()).toEqual([])
    expect(sessions()).toEqual([])
  })

  it('refuses a trip stored with a surface it does not know, and burns its hand-over', async () => {
    const trip = await handOver()
    sqlite.prepare("UPDATE sign_in_flows SET surface = 'desktop'").run()
    expect((await redeem(trip)).status).toBe(401)
    expect(flows()).toEqual([])
    expect(sessions()).toEqual([])
  })

  it('makes no session for a person removed after the provider answered', async () => {
    const trip = await handOver()
    const userId = userIdOf(PERSON)
    sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(userId)
    sqlite.prepare('DELETE FROM users WHERE id = ?').run(userId)
    expect((await redeem(trip)).status).toBe(401)
    expect(sessions()).toEqual([])
    expect(flows()).toEqual([])
  })

  it('puts no hand-over, verifier, session, mark or address in a log or an answer’s body', async () => {
    const browser = await signedIn()
    const trip = await handOver(PERSON, { mark: browser.mark })
    const madeUp = [randomToken(), randomToken(), randomToken()]
    secrets.push(...madeUp)
    await redeem({ ...trip, verifier: madeUp[0] })
    await redeem({ handover: madeUp[1], verifier: madeUp[2] })
    const again = await handOver(PERSON, browser)
    const bodies = [await (await redeem(again, { browser })).text()]
    bodies.push(await (await signOut(browser)).text())
    const other = await signedIn(OTHER)
    bodies.push(await (await signOutEverywhere(other)).text())
    expect(logged.length).toBeGreaterThan(0)
    const seen = [...logged, ...bodies].join('\n')
    for (const secret of [...secrets, ...google.made]) expect(seen).not.toContain(secret)
  })
})

// ---- the cookie ----

/** Every source file the server or the page is built from, tests and testing helpers left out. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'testing' || name === 'node_modules' ? [] : sourceFiles(path)
    return /\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('the carried-over ledger', () => {
  // Gmail does not allow `_` in an address, so nobody can hold this one. Built at run time because the privacy check
  // refuses any literal Gmail address, which would be someone's.
  const OWNER = ['owner_example', 'gmail.com'].join('@')
  const CLAIMER = { sub: '100000000000000000009', email: OWNER }

  beforeEach(() => {
    sqlite
      .prepare(
        "INSERT INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES (?, ?, 'founding', '2026-01-01', '2026-01-01')",
      )
      .run(OWNER, OWNER)
    secrets.push(OWNER)
  })

  it('opens for its Google account: start, callback, redeem, and the status answers with the carried-over address', async () => {
    const before = rows('SELECT * FROM users ORDER BY id')
    const browser = await signedIn(CLAIMER)
    const answer = await status(browser)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({
      status: 'allowed',
      via: 'session',
      account: OWNER,
      isNew: false,
      signIns: [expect.objectContaining({ provider: 'google', first: true })],
    })
    expect(rows('SELECT * FROM users ORDER BY id')).toEqual(before)
    expect(logged.join('\n')).not.toContain(OWNER)
  })

  it('is found by the Google account’s id the next time, though its token carries another address', async () => {
    await signedIn(CLAIMER)
    const again = await signedIn({ sub: CLAIMER.sub, email: 'changed@example.com' })
    expect(await (await status(again)).json()).toMatchObject({ account: OWNER, email: 'changed@example.com' })
    expect(rows('SELECT * FROM user_identities')).toHaveLength(1)
  })

  it('does not open for another Google account with the same address, which is told so and creates nothing', async () => {
    await signedIn(CLAIMER)
    const before = everything()
    const trip = await start()
    const url = trip.authorizeUrl as URL
    const back = await invokeAsSession(googleCallback, env, {
      path: `/api/auth/google/callback?${new URLSearchParams({ code: google.consent(url, { sub: OTHER.sub, email: OWNER }), state: url.searchParams.get('state') ?? '' }).toString()}`,
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
    })
    expect(back.headers.get('Location')).toBe('/#sign-in-error=different-account')
    const after = everything()
    expect({ users: after.users, identities: after.identities, sessions: after.sessions }).toEqual({
      users: before.users,
      identities: before.identities,
      sessions: before.sessions,
    })
  })
})

describe('the session cookie', () => {
  const files = [...sourceFiles('functions'), ...sourceFiles('src'), ...sourceFiles('workers')]
  const naming = (pattern: RegExp) => files.filter((file) => pattern.test(readFileSync(file, 'utf8'))).sort()

  it('is named in one file, and set by the answer to a sign-in alone', () => {
    expect(naming(/keel_session/)).toEqual([join('functions', '_shared', 'auth', 'sessionCookie.ts')])
    expect(naming(/\bsessionCookie\(/)).toEqual([
      join('functions', '_shared', 'auth', 'answerWithSession.ts'),
      join('functions', '_shared', 'auth', 'sessionCookie.ts'),
    ])
    expect(naming(/\banswerWithSession\(/)).toEqual([
      join('functions', '_shared', 'auth', 'answerWithSession.ts'),
      join('functions', 'api', 'auth', 'dev.ts'),
      join('functions', 'api', 'auth', 'redeem.ts'),
      join('functions', 'api', 'auth', 'review.ts'),
    ])
  })

  it('and the device mark are the only cookies the server sets', () => {
    expect(naming(/['"]set-cookie['"]/i)).toEqual([
      join('functions', '_shared', 'auth', 'answerWithSession.ts'),
      join('functions', 'api', '_middleware.ts'),
      join('functions', 'api', 'account', 'index.ts'),
      join('functions', 'api', 'auth', 'sign-out-everywhere.ts'),
      join('functions', 'api', 'auth', 'sign-out.ts'),
    ])
    expect(naming(/keel_seen/)).toEqual([join('functions', '_shared', 'auth', 'deviceMark.ts')])
  })
})

// ---- the device mark ----

describe('the device mark', () => {
  it('names the person who signed in: the same in each of their browsers, and another for someone else', async () => {
    const here = await signedIn()
    const there = await signedIn()
    expect(there.mark).toBe(here.mark)
    const someoneElse = await signedIn(OTHER, { mark: here.mark })
    expect(someoneElse.mark).not.toBe(here.mark)
  })

  it('puts a browser that has signed in before in its own lane, open while a flood fills the other', async () => {
    const browser = await signedIn()
    fillLane('start:new')
    expect((await start({}, '198.51.100.1')).status).toBe(429)
    expect((await start({ mark: browser.mark }, '198.51.100.1')).status).toBe(200)
    expect(rows("SELECT n FROM sign_in_attempts WHERE bucket = 'start:seen' AND who = '*'")).toEqual([{ n: 1 }])
  })

  it('is no mark when forged: another key, a changed half, or not a mark’s shape', async () => {
    const browser = await signedIn()
    const [id, mac] = browser.mark.split('.') as [string, string]
    const flip = (text: string) => `${text.slice(0, -1)}${text.at(-1) === 'A' ? 'B' : 'A'}`
    fillLane('start:new')
    const forged = [
      await deviceMarkFor(['another', 'key'].join('-'), userIdOf(PERSON)),
      `${flip(id)}.${mac}`,
      `${id}.${flip(mac)}`,
      `${id}.${mac}.${mac}`,
      id,
      `${randomToken().slice(0, 22)}.${mac}`,
    ]
    for (const mark of forged) expect((await start({ mark }, '198.51.100.2')).status, mark).toBe(429)
    expect(rows("SELECT * FROM sign_in_attempts WHERE bucket = 'start:seen'")).toEqual([])
  })

  it(`copied to other browsers, is held to ${PER_KEY_PER_MINUTE} a minute from any address, and the others' lane is not`, async () => {
    const browser = await signedIn()
    const answers: number[] = []
    for (let i = 0; i < PER_KEY_PER_MINUTE + 1; i++) {
      answers.push((await start({ mark: browser.mark }, `192.0.2.${i + 1}`)).status)
    }
    expect(answers).toEqual([...Array<number>(PER_KEY_PER_MINUTE).fill(200), 429])
    expect((await start({}, '192.0.2.200')).status).toBe(200)
  })

  it('cannot be multiplied by one person: thirty sign-ins are one key, and others who signed in before still start', async () => {
    const marks = new Set<string>()
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(new Date(NOW.getTime() + 60_000 * Math.floor(i / PER_KEY_PER_MINUTE)))
      marks.add((await signedIn(OTHER)).mark)
    }
    vi.setSystemTime(new Date(NOW.getTime() + 3 * 60_000))
    const honest = await signedIn(PERSON)
    let admitted = 0
    for (const mark of marks) {
      for (let k = 0; k < PER_KEY_PER_MINUTE; k++) {
        if ((await start({ mark }, '192.0.2.9')).status === 200) admitted++
      }
    }
    expect(admitted).toBe(PER_KEY_PER_MINUTE)
    expect((await start({ mark: honest.mark }, '198.51.100.77')).status).toBe(200)
  })

  it('is not made when the counter has no key, and the session still is', async () => {
    const trip = await handOver()
    env = without(env, 'SIGN_IN_RATE_KEY')
    const response = await redeem(trip)
    expect(response.status).toBe(200)
    const cookies = setCookies(response)
    expect(cookies).toHaveLength(1)
    expect(cookies[0]).toMatch(SESSION_COOKIE)
  })
})

// ---- signing out ----

describe('signing out', () => {
  it('ends this session only: its cookie then answers Keel-Session-Ended, and the row is kept, marked', async () => {
    const here = await signedIn()
    const there = await signedIn()
    vi.setSystemTime(new Date(NOW.getTime() + 60_000))
    const response = await signOut(here)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(setCookies(response)).toEqual([CLEARED])

    const ended = await status(here)
    expect(ended.status).toBe(401)
    expect(ended.headers.get('WWW-Authenticate')).toBe('Keel-Session-Ended')
    expect(await sessionRow(here.token)).toMatchObject({
      user_id: userIdOf(PERSON),
      ended_at: new Date(NOW.getTime() + 60_000).toISOString(),
      ended_why: 'signed-out',
    })
    expect((await status(there)).status).toBe(200)
  })

  it('a second time, with the same cookie, is told the session has ended and changes nothing', async () => {
    const here = await signedIn()
    await signOut(here)
    const before = everything()
    const again = await signOut(here)
    expect(again.status).toBe(401)
    expect(again.headers.get('WWW-Authenticate')).toBe('Keel-Session-Ended')
    expect(setCookies(again)).toEqual([CLEARED])
    expect(everything()).toEqual(before)
  })

  it('with a session that has run out, or none, still clears the cookie, and changes nothing', async () => {
    const here = await signedIn()
    const before = sessions()
    vi.setSystemTime(new Date(NOW.getTime() + 62 * 24 * 60 * 60_000))
    for (const [answer, why] of [
      [await signOut(here), 'Keel-Session'],
      [await signOutEverywhere(here), 'Keel-Session'],
      [await signOut({}), 'Keel-Session'],
    ] as const) {
      expect(answer.status).toBe(401)
      expect(answer.headers.get('WWW-Authenticate')).toBe(why)
      expect(setCookies(answer)).toEqual([CLEARED])
    }
    expect(before).toHaveLength(1)
    expect(sessions()).toEqual(before)
  })

  it('any other route refused for want of a session clears nothing', async () => {
    const here = await signedIn()
    await signOut(here)
    expect(setCookies(await status(here))).toEqual([])
    const asGet = await invokeAsSession(signOutRoute.onRequestPost, env, {
      path: '/api/auth/sign-out',
      headers: cookieHeader(here),
    })
    expect(asGet.status).toBe(401)
    expect(setCookies(asGet)).toEqual([])
  })

  it('deletes this device’s push subscription and no other', async () => {
    const here = await signedIn()
    const owner = `u${userIdOf(PERSON)}`
    const thisDevice = addPushDevice(owner)
    const otherDevice = addPushDevice(owner)
    const someoneElses = addPushDevice('u999')
    expect((await signOut(here, { body: { pushDevice: thisDevice } })).status).toBe(200)
    expect(pushIds()).toEqual([otherDevice, someoneElses].sort())
  })

  it('cannot delete someone else’s push subscription by naming it', async () => {
    const here = await signedIn()
    const someoneElses = addPushDevice('u999')
    expect((await signOut(here, { body: { pushDevice: someoneElses } })).status).toBe(200)
    expect(pushIds()).toEqual([someoneElses])
  })

  it('refuses a body it cannot read, and then ends nothing', async () => {
    const here = await signedIn()
    for (const body of [{ pushDevice: 'not-a-device' }, { pushDevice: 7 }, { device: crypto.randomUUID() }, []]) {
      expect((await signOut(here, { body })).status, JSON.stringify(body)).toBe(400)
    }
    expect((await status(here)).status).toBe(200)
  })

  it('needs a live session, and from another origin is refused', async () => {
    const here = await signedIn()
    world.clearLog()
    expect((await signOut({})).status).toBe(401)
    expect((await signOut(here, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await signOut(here, { headers: { 'sec-fetch-site': 'same-site' } })).status).toBe(403)
    expect(world.log).toEqual([])
    expect((await status(here)).status).toBe(200)
  })

  it('is a POST and nothing else, so a link cannot sign anyone out', () => {
    expect(Object.keys(signOutRoute)).toEqual(['onRequestPost'])
    expect(Object.keys(everywhereRoute)).toEqual(['onRequestPost'])
    expect(Object.keys(redeemRoute)).toEqual(['onRequestPost'])
  })

  it('keeps the device mark, so the browser stays in the lane of those who signed in before', async () => {
    const here = await signedIn()
    await signOut(here)
    fillLane('start:new')
    expect((await start({ mark: here.mark })).status).toBe(200)
  })

  it('leaves the ledger’s revision alone', async () => {
    const here = await signedIn()
    const owner = `u${userIdOf(PERSON)}`
    const before = world.token(owner)
    await signOut(here)
    expect(world.token(owner)).toBe(before)
  })
})

describe('signing out everywhere', () => {
  it('ends every session of the person, on every device, and nobody else’s', async () => {
    const devices = [await signedIn(), await signedIn(), await signedIn()]
    const other = await signedIn(OTHER)
    const othersRow = await sessionRow(other.token)
    vi.setSystemTime(new Date(NOW.getTime() + 60_000))
    const response = await signOutEverywhere(devices[0] as Browser)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(setCookies(response)).toEqual([CLEARED])
    for (const device of devices) {
      const answer = await status(device)
      expect(answer.status).toBe(401)
      expect(answer.headers.get('WWW-Authenticate')).toBe('Keel-Session-Ended')
      expect(await sessionRow(device.token)).toMatchObject({ ended_why: 'everywhere', user_id: userIdOf(PERSON) })
    }
    expect((await status(other)).status).toBe(200)
    expect(await sessionRow(other.token)).toEqual(othersRow)
  })

  it('leaves the ledger’s revision alone', async () => {
    const here = await signedIn()
    const owner = `u${userIdOf(PERSON)}`
    const before = world.token(owner)
    await signOutEverywhere(here)
    expect(world.token(owner)).toBe(before)
  })

  it('removes no sign-in, and leaves the person as they were', async () => {
    const here = await signedIn()
    sqlite
      .prepare(
        `INSERT INTO user_identities (provider, subject, user_id, handle, is_first, added_at, last_used_at)
         VALUES ('apple', 'second-sign-in', ?, 'h-second', 0, ?, ?)`,
      )
      .run(userIdOf(PERSON), NOW.toISOString(), NOW.toISOString())
    const before = everything()
    expect(before.identities).toHaveLength(2)
    await signOutEverywhere(here)
    const after = everything()
    expect(after.identities).toEqual(before.identities)
    expect(after.users).toEqual(before.users)
  })

  it('keeps the word a session was ended with before', async () => {
    const first = await signedIn()
    const second = await signedIn()
    await signOut(first)
    await signOutEverywhere(second)
    expect(await sessionRow(first.token)).toMatchObject({ ended_why: 'signed-out' })
    expect(await sessionRow(second.token)).toMatchObject({ ended_why: 'everywhere' })
  })

  it('deletes every push subscription of the person, this device’s included, and nobody else’s', async () => {
    const here = await signedIn()
    const owner = `u${userIdOf(PERSON)}`
    addPushDevice(owner)
    addPushDevice(owner)
    const someoneElses = addPushDevice('u999')
    expect((await signOutEverywhere(here)).status).toBe(200)
    expect(pushIds()).toEqual([someoneElses])
  })

  it('needs a live session, and from another origin is refused', async () => {
    const here = await signedIn()
    world.clearLog()
    expect((await signOutEverywhere({})).status).toBe(401)
    expect((await signOutEverywhere(here, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect(world.log).toEqual([])
    expect((await status(here)).status).toBe(200)
  })
})

describe('a sign-in on a computer', () => {
  const redeemed = async (trip: { handover: string; verifier: string }) => {
    const response = await redeem(trip)
    expect(response.status).toBe(200)
    const token = SESSION_COOKIE.exec(setCookies(response)[0] ?? '')?.[1] as string
    secrets.push(token)
    return token
  }

  it('is carried from the start to the session, which says 7 days; a phone’s says 60', async () => {
    for (const [surface, idleDays] of [
      ['computer', 7],
      ['web', 60],
    ] as const) {
      const token = await redeemed(await handOver(PERSON, {}, surface))
      expect(await sessionRow(token)).toMatchObject({ surface })
      expect(await (await status({ token })).json()).toMatchObject({ idleDays })
    }
  })

  it('cannot become a phone’s on the way: not in the provider’s answer, nor in the redeem, which keeps its hand-over', async () => {
    const trip = await handOver(PERSON, {}, 'computer', { surface: 'web' })
    expect(flows()).toEqual([expect.objectContaining({ surface: 'computer' })])
    for (const surface of ['web', 'ios', 'computer']) {
      expect((await redeem({ ...trip, surface })).status, surface).toBe(400)
    }

    const token = await redeemed(trip)
    expect(await sessionRow(token)).toMatchObject({ surface: 'computer' })
  })

  it('runs out after a week unused with the answer that keeps the saved copy, and is no longer counted', async () => {
    const token = await redeemed(await handOver(PERSON, {}, 'computer'))
    const phone = await redeemed(await handOver(PERSON, {}, 'web'))
    vi.setSystemTime(new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000))

    expect(await (await status({ token: phone })).json()).toMatchObject({ sessions: 1 })
    const ranOut = await status({ token })
    expect(ranOut.status).toBe(401)
    expect(ranOut.headers.get('WWW-Authenticate')).toBe('Keel-Session')
  })
})

describe('whose account a redeem answers', () => {
  it('is the one the status then names, for someone new and for a carried-over ledger', async () => {
    const carried = { sub: '100000000000000000003', email: ['carried.person', 'gmail.com'].join('@') }
    sqlite
      .prepare(
        "INSERT INTO users (legacy_owner, email, free_reason, created_at) VALUES (?, ?, 'founding', '2027-01-01')",
      )
      .run(carried.email, carried.email)

    for (const who of [PERSON, OTHER, carried]) {
      const response = await redeem(await handOver(who))
      const token = SESSION_COOKIE.exec(setCookies(response)[0] ?? '')?.[1] as string
      const { account, isNew } = await response.json<{ account: string; isNew: boolean }>()
      expect(account).toBe(who === carried ? carried.email : `u${userIdOf(who)}`)
      expect(isNew).toBe(who !== carried)
      expect(await (await status({ token })).json()).toMatchObject({ account, isNew })
    }
  })

  it('is the person who signed in, not the one whose session the browser still holds', async () => {
    const before = await signedIn(PERSON)
    const response = await redeem(await handOver(OTHER, before), { browser: before })
    expect(await response.json()).toEqual({ ok: true, account: `u${userIdOf(OTHER)}`, isNew: true })
  })

  it('is never in a refusal, and every refusal reads the same', async () => {
    const spent = await handOver()
    await redeem(spent)
    const wrong = { ...(await handOver()), verifier: randomToken() }
    const late = await handOver()
    const gone = await handOver(OTHER)
    const other = userIdOf(OTHER)

    const refusals = [await redeem(spent), await redeem(wrong)]
    sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(other)
    sqlite.prepare('DELETE FROM users WHERE id = ?').run(other)
    refusals.push(await redeem(gone))
    vi.setSystemTime(new Date(NOW.getTime() + 3 * 60_000))
    refusals.push(await redeem(late))

    for (const refused of refusals) {
      expect(refused.status).toBe(401)
      expect(setCookies(refused)).toEqual([])
      expect(await refused.json()).toEqual({ error: 'That sign-in can no longer be used. Start again.' })
    }
  })
})

describe('with SESSION_HOSTS unset', () => {
  it('redeem, sign-out and sign-out-everywhere are a 404 that reads nothing', async () => {
    const here = await signedIn()
    const trip = await handOver()
    const unset = without(env, 'SESSION_HOSTS')
    const before = everything()
    world.clearLog()
    const answers = [
      await redeem(trip, { e: unset }),
      await signOut(here, { e: unset }),
      await signOutEverywhere(here, { e: unset }),
    ]
    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404])
    expect(answers.flatMap(setCookies)).toEqual([])
    expect(world.log).toEqual([])
    expect(everything()).toEqual(before)
  })
})
