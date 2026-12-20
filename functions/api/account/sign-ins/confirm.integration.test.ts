// @vitest-environment node
/**
 * Confirming it is the person: a signed-in start, a stand-in Google or Apple, the callback and a signed-in finish,
 * through the real middleware over the real migrations, and everything that must not pass for it. People, sign-ins and
 * sessions are written by the test; every token, code and verifier is made at run time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import { deviceMarkFor } from '#functions/_shared/auth/deviceMark.ts'
import { requireProof } from '#functions/_shared/auth/proof.ts'
import { providerKeys } from '#functions/_shared/auth/providers/idTokens.ts'
import { GOOGLE_AUTHORIZE_URL } from '#functions/_shared/auth/providers/authorizeUrl.ts'
import { PUBLIC_ROUTES } from '#functions/_shared/auth/publicRoutes.ts'
import { PER_KEY_PER_MINUTE } from '#functions/_shared/auth/rateCounter.ts'
import { createSession, endSessionsOfRemovedPerson, hashSessionToken } from '#functions/_shared/auth/sessions.ts'
import { hashOf, pkceChallenge, randomToken } from '#functions/_shared/auth/signInFlows.ts'
import { OWNER, createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { SESSION_HOST, invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { everything, rowsNamed } from '#functions/_shared/testing/peopleKit.ts'
import { createStandInApple, type StandInApple } from '#functions/_shared/testing/standInApple.ts'
import {
  STAND_IN_GOOGLE_CLIENT,
  STAND_IN_GOOGLE_SECRET,
  createStandInGoogle,
  type StandInGoogle,
} from '#functions/_shared/testing/standInGoogle.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as appleCallback } from '#functions/api/auth/apple/callback.ts'
import { onRequestGet as googleCallback } from '#functions/api/auth/google/callback.ts'
import { onRequestPost as publicRedeem } from '#functions/api/auth/redeem.ts'
import { onRequestPost as publicStart } from '#functions/api/auth/start.ts'
import { onRequestPost as signOutEverywhere } from '#functions/api/auth/sign-out-everywhere.ts'
import { onRequestDelete as deleteAccount, onRequestGet as getAccount } from '../index'
import { onRequestPost as postFinish } from './finish'
import { onRequestPost as postStart } from './start'

/** A fixed moment, 20 seconds into a minute, so nothing depends on today's date. */
const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))
const MINUTE = 60_000
const RATE_KEY = ['rate', 'key', 'for', 'tests'].join('-')

const ANA = { sub: '100000000000000000001', email: 'ana@example.com' }
/** A second Google account of Ana's, added later. */
const ANA_LATER = { sub: '100000000000000000002', email: 'ana.later@example.com' }
const ANA_APPLE = { sub: '000001.test.0001', email: 'ana.relay@example.com' }
const THIEF = { sub: '100000000000000000009', email: 'thief@example.com' }
const STRANGER = { sub: '100000000000000000010', email: 'stranger@example.com' }

let sqlite: DatabaseSync
let world: World
let env: Env
let google: StandInGoogle
let apple: StandInApple
/** Every console line the code under test wrote. */
let logged: string[]
/** Everything that must never reach a log or an answer. */
let secrets: string[]
let providerCalls: string[]

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  google = await createStandInGoogle(() => new Date())
  apple = await createStandInApple(() => new Date())
  env = {
    ...withSessionHost(world.env),
    ...apple.settings,
    GOOGLE_CLIENT_ID: STAND_IN_GOOGLE_CLIENT,
    GOOGLE_CLIENT_SECRET: STAND_IN_GOOGLE_SECRET,
    SIGN_IN_RATE_KEY: RATE_KEY,
  }
  providerKeys.clear()
  providerCalls = []
  const standIn: typeof fetch = (
    input,
    init,
  ) => {
    const url = input instanceof Request ? input.url : input.toString()
    providerCalls.push(url)
    return new URL(url).hostname.endsWith('apple.com') ? apple.fetch(input, init) : google.fetch(input, init)
  }
  vi.stubGlobal('fetch', standIn)
  logged = []
  secrets = [RATE_KEY, STAND_IN_GOOGLE_SECRET, ANA.sub, THIEF.sub, ANA_APPLE.sub]
  for (const who of [ANA, ANA_LATER, ANA_APPLE, THIEF, STRANGER]) secrets.push(who.email)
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

// ---- people and their sessions ----

type Provider = 'google' | 'apple'
type Who = { sub: string; email: string }

/** A person made with the sign-in `first`, with a ledger and not entitled to anything, as someone new is. */
function person(
  first: Who,
  provider = 'google',
): number {
  const userId = Number(
    sqlite
      .prepare('INSERT INTO users (email, welcomed_at, created_at) VALUES (?, ?, ?) RETURNING id')
      .get(first.email, NOW.toISOString(), NOW.toISOString())?.id,
  )
  attach(userId, first, provider, true)
  return userId
}

function attach(
  userId: number,
  who: Who,
  provider: string,
  first = false,
): void {
  sqlite
    .prepare(
      `INSERT INTO user_identities (provider, subject, user_id, handle, email, is_first, added_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(provider, who.sub, userId, crypto.randomUUID(), who.email, first ? 1 : 0, NOW.toISOString(), NOW.toISOString())
}

async function signIn(userId: number): Promise<string> {
  const { token } = await createSession(env.DB, { userId, provider: 'google', surface: 'web' }, new Date())
  secrets.push(token, await hashSessionToken(token))
  return token
}

// ---- the page's side ----

const sameOrigin = { 'sec-fetch-site': 'same-origin' }

interface Trip {
  status: number
  headers: Headers
  body: { authorizeUrl?: string; error?: string; code?: string }
  url: URL | null
  verifier: string
}

async function start(
  token: string | null,
  options: {
    purpose?: unknown
    provider?: Provider
    also?: Record<string, unknown>
    headers?: Record<string, string>
    e?: Env
  } = {},
): Promise<Trip> {
  const verifier = randomToken()
  const response = await invokeAsSession(postStart, options.e ?? env, {
    method: 'POST',
    path: '/api/account/sign-ins/start',
    token,
    body: {
      provider: options.provider ?? 'google',
      purpose: options.purpose ?? 'prove',
      challenge: await pkceChallenge(verifier),
      surface: 'web',
      ...options.also,
    },
    headers: { ...sameOrigin, ...options.headers },
  })
  const body = await response.json<Trip['body']>()
  const url = body.authorizeUrl === undefined ? null : new URL(body.authorizeUrl)
  secrets.push(verifier)
  if (url !== null) secrets.push(url.searchParams.get('state') as string, url.searchParams.get('nonce') as string)
  return { status: response.status, headers: response.headers, body, url, verifier }
}

/** The person agrees as `who` on the provider's page and is sent back, with `also` added to what the provider sends. */
async function comeBack(
  trip: Trip,
  who: Who,
  also: Record<string, string> = {},
): Promise<string> {
  const url = trip.url as URL
  const state = url.searchParams.get('state') as string
  const viaGoogle = `${url.origin}${url.pathname}` === GOOGLE_AUTHORIZE_URL
  const query = new URLSearchParams({ code: (viaGoogle ? google : apple).consent(url, who), state, ...also }).toString()
  const crossSite = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }
  const response = viaGoogle
    ? await invokeAsSession(googleCallback, env, {
        path: `/api/auth/google/callback?${query}`,
        headers: crossSite,
      })
    : await invokeAsSession(appleCallback, env, {
        method: 'POST',
        path: '/api/auth/apple/callback',
        rawBody: query,
        headers: { ...crossSite, 'content-type': 'application/x-www-form-urlencoded' },
      })
  expect(response.status).toBe(303)
  expect(response.headers.getSetCookie()).toEqual([])
  return response.headers.get('Location') ?? ''
}

interface HandOver {
  handover: string
  verifier: string
}

/** Start and callback, both as they should go: what the page then holds. */
async function handOver(
  token: string,
  who: Who = ANA,
  options: { purpose?: 'prove' | 'link'; provider?: Provider } = {},
): Promise<HandOver> {
  const trip = await start(token, options)
  expect(trip.status).toBe(200)
  const landed = await comeBack(trip, who)
  expect(landed).toMatch(/^\/#signed-in=[A-Za-z0-9_-]{43}$/)
  const handover = landed.replace('/#signed-in=', '')
  secrets.push(handover)
  return { handover, verifier: trip.verifier }
}

function finish(
  token: string | null,
  body: unknown,
  options: { headers?: Record<string, string>; e?: Env } = {},
): Promise<Response> {
  return invokeAsSession(postFinish, options.e ?? env, {
    method: 'POST',
    path: '/api/account/sign-ins/finish',
    token,
    body,
    headers: { ...sameOrigin, ...options.headers },
  })
}

async function prove(
  token: string,
  who: Who = ANA,
  provider: Provider = 'google',
): Promise<void> {
  expect((await finish(token, await handOver(token, who, { provider }))).status).toBe(200)
}

const everywhere = (token: string) =>
  invokeAsSession(signOutEverywhere, env, {
    method: 'POST',
    path: '/api/auth/sign-out-everywhere',
    token,
    headers: sameOrigin,
  })

// ---- the server's tables ----

const rows = (
  sql: string,
  ...params: Array<string | number>
) => (sqlite.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((row) => ({ ...row }))
const flows = () => rows('SELECT * FROM sign_in_flows')
const attempts = () => rows('SELECT * FROM sign_in_attempts ORDER BY bucket, who')
/** Who can get into what: no confirmation may change any of it. */
const whoGetsIn = () => ({
  users: rows('SELECT * FROM users ORDER BY id'),
  identities: rows('SELECT * FROM user_identities ORDER BY provider, subject'),
  sessions: rows('SELECT token_hash, user_id, ended_at FROM sessions ORDER BY token_hash'),
})
const proofs = () =>
  rows('SELECT token_hash, proved_at, proved_provider, proved_subject FROM sessions WHERE proved_at IS NOT NULL')
const holdsProof = async (token: string) =>
  requireProof(env.DB, await hashSessionToken(token)).then(
    () => true,
    () => false,
  )
const codeOf = async (response: Response) => (await response.json<{ code?: string }>()).code

// ---- the tests ----

describe('confirming it is the person', () => {
  it('sends them to Google to choose an account, with no login_hint, and stamps their session when they come back', async () => {
    const userId = person(ANA)
    const token = await signIn(userId)
    const before = whoGetsIn()

    const trip = await start(token)
    expect(trip.status).toBe(200)
    const url = trip.url as URL
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: STAND_IN_GOOGLE_CLIENT,
      redirect_uri: `https://${SESSION_HOST}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email',
      state: expect.any(String) as unknown,
      nonce: expect.any(String) as unknown,
      code_challenge: expect.any(String) as unknown,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    })
    expect(url.searchParams.has('login_hint')).toBe(false)
    expect(flows()).toEqual([
      expect.objectContaining({
        state_hash: await hashOf(url.searchParams.get('state') as string),
        mode: 'prove',
        phase: 'started',
        user_id: userId,
        session_hash: await hashSessionToken(token),
      }),
    ])

    const landed = await comeBack(trip, ANA)
    const handover = landed.replace('/#signed-in=', '')
    secrets.push(handover)
    // Only the proven sign-in's id, and no person it could sign in.
    expect(flows()).toEqual([
      expect.objectContaining({
        mode: 'prove',
        phase: 'returned',
        proved_subject: ANA.sub,
        resolved_user_id: null,
        pkce_verifier: null,
      }),
    ])
    expect(proofs()).toEqual([])

    const response = await finish(token, { handover, verifier: trip.verifier })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(response.headers.getSetCookie()).toEqual([])
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(proofs()).toEqual([
      {
        token_hash: await hashSessionToken(token),
        proved_at: NOW.toISOString(),
        proved_provider: 'google',
        proved_subject: ANA.sub,
      },
    ])
    expect(flows()).toEqual([])
    expect(whoGetsIn()).toEqual(before)
  })

  it('starts from a computer, and whatever surface it names changes nothing of how long the session may go unused', async () => {
    const userId = person(ANA)
    for (const [ofSession, ofTrip] of [
      ['computer', 'web'],
      ['web', 'computer'],
    ] as const) {
      const { token } = await createSession(env.DB, { userId, provider: 'google', surface: ofSession })
      secrets.push(token)
      const limits = () => rows('SELECT last_seen_at, idle_expires_at FROM sessions WHERE surface = ?', ofSession)
      const before = limits()
      expect(before).toHaveLength(1)
      const trip = await start(token, { also: { surface: ofTrip } })
      const handover = (await comeBack(trip, ANA)).replace('/#signed-in=', '')
      expect((await finish(token, { handover, verifier: trip.verifier })).status).toBe(200)
      expect(limits()).toEqual(before)
    }
  })

  it('works the same with Apple for someone whose first sign-in is Apple', async () => {
    const token = await signIn(person(ANA_APPLE, 'apple'))
    const before = whoGetsIn()
    await prove(token, ANA_APPLE, 'apple')
    expect(await holdsProof(token)).toBe(true)
    expect(whoGetsIn()).toEqual(before)
  })

  it('counts for ten minutes, and only in the session that made it', async () => {
    const userId = person(ANA)
    const [token, elsewhere] = [await signIn(userId), await signIn(userId)]
    await prove(token)
    expect([await holdsProof(token), await holdsProof(elsewhere)]).toEqual([true, false])
    vi.setSystemTime(new Date(NOW.getTime() + 11 * MINUTE))
    expect(await holdsProof(token)).toBe(false)
  })
})

describe('only the first sign-in proves', () => {
  it('refuses one that is attached but not first, at the callback', async () => {
    const userId = person(ANA)
    attach(userId, ANA_LATER, 'google')
    const token = await signIn(userId)
    const before = whoGetsIn()
    expect(await comeBack(await start(token), ANA_LATER)).toBe('/#sign-in-error=not-first')
    expect(flows()).toEqual([])
    expect(proofs()).toEqual([])
    expect(whoGetsIn()).toEqual(before)
  })

  it('refuses someone else’s: the thief’s own, and one nobody has, which creates nobody', async () => {
    person(THIEF)
    const token = await signIn(person(ANA))
    const before = whoGetsIn()
    for (const who of [THIEF, STRANGER]) {
      expect(await comeBack(await start(token), who)).toBe('/#sign-in-error=not-first')
    }
    expect(proofs()).toEqual([])
    expect(whoGetsIn()).toEqual(before)
  })

  it('refuses a start with another provider before anything is counted or written', async () => {
    const userId = person(ANA)
    attach(userId, ANA_APPLE, 'apple')
    const trip = await start(await signIn(userId), { provider: 'apple' })
    expect([trip.status, trip.body.code]).toEqual([409, 'not_first_sign_in'])
    expect([flows(), attempts()]).toEqual([[], []])
  })

  it('refuses the reviewer, and anyone with no first sign-in, whichever provider they ask for', async () => {
    const reviewer = await signIn(person({ sub: 'reviewer', email: 'review@example.com' }, 'review'))
    const lost = person(ANA)
    sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(lost)
    attach(lost, ANA_LATER, 'google')
    for (const token of [reviewer, await signIn(lost)]) {
      for (const provider of ['google', 'apple'] as const) {
        const trip = await start(token, { provider })
        expect([trip.status, trip.body.code]).toEqual([409, 'not_first_sign_in'])
      }
    }
    expect(flows()).toEqual([])
  })

  it('refuses a first sign-in that stopped being theirs before the finish', async () => {
    const userId = person(ANA)
    const token = await signIn(userId)
    const trip = await handOver(token)
    sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(userId)
    const response = await finish(token, trip)
    expect([response.status, await codeOf(response)]).toEqual([409, 'start_again'])
    expect(proofs()).toEqual([])
  })
})

describe('the hand-over of a confirmation', () => {
  it('needs the verifier of the page that started it, and is burned without it', async () => {
    const token = await signIn(person(ANA))
    const trip = await handOver(token)
    const wrong = await finish(token, { handover: trip.handover, verifier: randomToken() })
    expect([wrong.status, await codeOf(wrong)]).toEqual([409, 'start_again'])
    expect(flows()).toEqual([])
    expect((await finish(token, trip)).status).toBe(409)
    expect(proofs()).toEqual([])
  })

  it('counts only in the session that started it, and is burned anywhere else', async () => {
    const userId = person(ANA)
    const [token, elsewhere, thief] = [await signIn(userId), await signIn(userId), await signIn(person(THIEF))]
    for (const other of [elsewhere, thief]) {
      const trip = await handOver(token)
      expect((await finish(other, trip)).status).toBe(409)
      expect(flows()).toEqual([])
      expect((await finish(token, trip)).status).toBe(409)
    }
    expect(proofs()).toEqual([])
  })

  it('works once, and for two minutes', async () => {
    const token = await signIn(person(ANA))
    const [first, late] = [await handOver(token), await handOver(token)]
    expect((await finish(token, first)).status).toBe(200)
    sqlite.prepare('UPDATE sessions SET proved_at = NULL').run()
    expect((await finish(token, first)).status).toBe(409)
    vi.setSystemTime(new Date(NOW.getTime() + 2 * MINUTE))
    expect((await finish(token, late)).status).toBe(409)
    expect([flows(), proofs()]).toEqual([[], []])
  })

  it('of a sign-in is refused here and burned: no proof, and no session', async () => {
    const token = await signIn(person(ANA))
    const before = whoGetsIn()
    const trip = await publicTrip()
    const response = await finish(token, trip)
    expect([response.status, await codeOf(response)]).toEqual([409, 'start_again'])
    expect([flows(), proofs()]).toEqual([[], []])
    expect((await redeem(trip)).status).toBe(401)
    expect(whoGetsIn().sessions).toEqual(before.sessions)

    // By what the trip was for, and not only because a sign-in's row names no session and no proven sign-in.
    const dressed = await publicTrip()
    sqlite
      .prepare('UPDATE sign_in_flows SET session_hash = ?, proved_subject = ?')
      .run(await hashSessionToken(token), ANA.sub)
    expect((await finish(token, dressed)).status).toBe(409)
    expect([flows(), proofs()]).toEqual([[], []])
  })

  it('is refused and burned by the public redeem, which only signs in', async () => {
    const token = await signIn(person(ANA))
    await prove(token)
    const before = whoGetsIn()
    for (const purpose of ['prove', 'link'] as const) {
      const trip = await handOver(token, ANA, { purpose })
      const response = await redeem(trip)
      expect(response.status, purpose).toBe(401)
      expect(response.headers.getSetCookie(), purpose).toEqual([])
      expect((await finish(token, trip)).status, purpose).toBe(409)
      expect(flows(), purpose).toEqual([])
    }
    expect(whoGetsIn()).toEqual(before)
  })
})

/** A sign-in by the public routes, up to the hand-over. */
async function publicTrip(): Promise<HandOver> {
  const verifier = randomToken()
  const response = await invokeAsSession(publicStart, env, {
    method: 'POST',
    path: '/api/auth/start',
    body: { provider: 'google', challenge: await pkceChallenge(verifier), surface: 'web' },
    headers: sameOrigin,
  })
  const { authorizeUrl } = await response.json<{ authorizeUrl: string }>()
  const trip = { status: 200, headers: response.headers, body: {}, url: new URL(authorizeUrl), verifier }
  return { handover: (await comeBack(trip, ANA)).replace('/#signed-in=', ''), verifier }
}

const redeem = (body: HandOver) =>
  invokeAsSession(publicRedeem, env, { method: 'POST', path: '/api/auth/redeem', body, headers: sameOrigin })

describe('what a trip is for', () => {
  it('is fixed at the start: nothing the callback is sent changes it, either way', async () => {
    const token = await signIn(person(ANA))
    const claims = { mode: 'sign-in', purpose: 'link', user_id: '1', session_hash: 'x' }
    await comeBack(await start(token), ANA, claims)
    expect(flows()).toEqual([expect.objectContaining({ mode: 'prove', session_hash: await hashSessionToken(token) })])
    sqlite.prepare('DELETE FROM sign_in_flows').run()

    const response = await invokeAsSession(publicStart, env, {
      method: 'POST',
      path: '/api/auth/start',
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
      headers: sameOrigin,
    })
    const url = new URL((await response.json<{ authorizeUrl: string }>()).authorizeUrl)
    const trip = { status: 200, headers: response.headers, body: {}, url, verifier: '' }
    await comeBack(trip, ANA, { ...claims, mode: 'prove' })
    expect(flows()).toEqual([expect.objectContaining({ mode: 'sign-in', user_id: null, proved_subject: null })])
  })

  it('is one of two here, and whose it is comes from the session: any other field or purpose is a 400', async () => {
    const token = await signIn(person(ANA))
    for (const options of [
      { purpose: 'sign-in' },
      { purpose: 'PROVE' },
      { purpose: ['prove'] },
      { also: { mode: 'prove' } },
      { also: { user_id: 1 } },
      { also: { login_hint: ANA.email } },
    ]) {
      expect((await start(token, options)).status, JSON.stringify(options)).toBe(400)
    }
    const noPurpose = await invokeAsSession(postStart, env, {
      method: 'POST',
      path: '/api/account/sign-ins/start',
      token,
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
      headers: sameOrigin,
    })
    expect(noPurpose.status).toBe(400)
    expect([flows(), attempts()]).toEqual([[], []])
  })

  it('cannot be asked of the public start', async () => {
    const response = await invokeAsSession(publicStart, env, {
      method: 'POST',
      path: '/api/auth/start',
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web', purpose: 'prove' },
      headers: sameOrigin,
    })
    expect(response.status).toBe(400)
  })

  it('names a person and a session, or the callback refuses it before the provider is called', async () => {
    const token = await signIn(person(ANA))
    const trip = await start(token)
    sqlite.prepare('UPDATE sign_in_flows SET user_id = NULL').run()
    expect(await comeBack(trip, ANA)).toBe('/#sign-in-error=failed')
    expect([flows(), providerCalls]).toEqual([[], []])
  })
})

describe('a session that is no longer live', () => {
  type Ending = 'everywhere' | 'idle' | 'removed'
  const ANSWERS: Record<Ending, string> = {
    everywhere: 'Keel-Session-Ended',
    idle: 'Keel-Session',
    removed: 'Keel-Session-Ended',
  }

  /** Ends `token`'s session the way named; `other` is the same person's session on another device. */
  async function end(
    how: Ending,
    userId: number,
    other: string,
  ): Promise<void> {
    if (how === 'everywhere') expect((await everywhere(other)).status).toBe(200)
    else if (how === 'idle') sqlite.prepare('UPDATE sessions SET idle_expires_at = ?').run(NOW.toISOString())
    else {
      await endSessionsOfRemovedPerson(env.DB, userId, 'removed').run()
      sqlite.prepare('DELETE FROM user_identities WHERE user_id = ?').run(userId)
      sqlite.prepare('DELETE FROM users WHERE id = ?').run(userId)
    }
  }

  for (const how of ['everywhere', 'idle', 'removed'] as const) {
    it(`${how}, between the proof and a start: the start is refused and the proof is gone with it`, async () => {
      const userId = person(ANA)
      const [token, other] = [await signIn(userId), await signIn(userId)]
      await prove(token)
      await end(how, userId, other)
      const counted = attempts()
      const before = whoGetsIn().identities
      for (const purpose of ['link', 'prove']) {
        const trip = await start(token, { purpose })
        expect([trip.status, trip.headers.get('WWW-Authenticate')], purpose).toEqual([401, ANSWERS[how]])
      }
      expect([flows(), attempts(), whoGetsIn().identities]).toEqual([[], counted, before])
      expect(await holdsProof(token)).toBe(false)
    })

    it(`${how}, between a start and its finish: the finish is refused, and nothing is stamped or attached`, async () => {
      for (const purpose of ['link', 'prove'] as const) {
        sqlite.exec('DELETE FROM sessions; DELETE FROM user_identities; DELETE FROM users')
        const userId = person(ANA)
        const [token, other] = [await signIn(userId), await signIn(userId)]
        await prove(token)
        const trip = await handOver(token, purpose === 'link' ? STRANGER : ANA, { purpose })
        sqlite.prepare('UPDATE sessions SET proved_at = NULL, proved_provider = NULL, proved_subject = NULL').run()
        await end(how, userId, other)
        const before = whoGetsIn().identities
        const response = await finish(token, trip)
        expect([response.status, response.headers.get('WWW-Authenticate')]).toEqual([401, ANSWERS[how]])
        expect([proofs(), whoGetsIn().identities]).toEqual([[], before])
      }
    })
  }

  it('ended while the person was at the provider: the callback makes nothing of it, and the finish is refused', async () => {
    const userId = person(ANA)
    const [token, other] = [await signIn(userId), await signIn(userId)]
    const trip = await start(token)
    await end('everywhere', userId, other)
    const handover = (await comeBack(trip, ANA)).replace('/#signed-in=', '')
    const response = await finish(token, { handover, verifier: trip.verifier })
    expect(response.headers.get('WWW-Authenticate')).toBe('Keel-Session-Ended')
    expect(proofs()).toEqual([])
  })
})

describe('adding a sign-in, as far as it goes', () => {
  it('needs a proof to start, and without one writes and counts nothing', async () => {
    const token = await signIn(person(ANA))
    const trip = await start(token, { purpose: 'link' })
    expect([trip.status, trip.body.code]).toEqual([409, 'proof_required'])
    expect([flows(), attempts()]).toEqual([[], []])
  })

  it('is refused to somebody who has not started a ledger, who may still prove it is them to delete the account', async () => {
    const userId = person(ANA)
    sqlite.prepare('UPDATE users SET welcomed_at = NULL WHERE id = ?').run(userId)
    const token = await signIn(userId)
    const before = whoGetsIn()
    await prove(token)
    const [flowsBefore, attemptsBefore] = [flows(), attempts()]
    const trip = await start(token, { purpose: 'link' })
    expect([trip.status, trip.body.code]).toEqual([409, 'ledger_not_started'])
    expect([flows(), attempts()]).toEqual([flowsBefore, attemptsBefore])
    expect(await holdsProof(token)).toBe(true)
    expect(whoGetsIn()).toEqual(before)
  })

  it('does not start on a proof made in another session, or eleven minutes old', async () => {
    const userId = person(ANA)
    const [token, elsewhere] = [await signIn(userId), await signIn(userId)]
    await prove(token)
    expect((await start(elsewhere, { purpose: 'link' })).body.code).toBe('proof_required')
    vi.setSystemTime(new Date(NOW.getTime() + 11 * MINUTE))
    expect((await start(token, { purpose: 'link' })).body.code).toBe('proof_required')
  })

  it('keeps the proven sign-in on the trip and creates, claims and attaches nothing, at the callback or the finish', async () => {
    const carried = { sub: '100000000000000000011', email: ['carried.over', 'gmail.com'].join('@') }
    sqlite
      .prepare(
        "INSERT INTO users (legacy_owner, email, free_reason, created_at) VALUES (?, ?, 'founding', '2027-01-01')",
      )
      .run(carried.email, carried.email)
    person(THIEF)
    const token = await signIn(person(ANA))
    await prove(token)
    const before = whoGetsIn()
    // Nobody's, someone else's, one that would claim a carried-over ledger, and the person's own.
    for (const who of [STRANGER, THIEF, carried, ANA]) {
      const trip = await handOver(token, who, { purpose: 'link' })
      expect(flows()).toEqual([
        expect.objectContaining({
          mode: 'link',
          proved_subject: who.sub,
          resolved_user_id: null,
        }),
      ])
      const response = await finish(token, trip)
      expect([response.status, await codeOf(response)]).toEqual([501, 'not_available'])
      expect(flows()).toEqual([])
    }
    expect(whoGetsIn()).toEqual(before)
    // Nothing changed, so the proof was not used.
    expect(await holdsProof(token)).toBe(true)
  })

  it('leaves nothing of the sign-in but its id on a trip nobody finishes: no address, no Apple token', async () => {
    const token = await signIn(person(ANA))
    await prove(token)
    await handOver(token, STRANGER, { purpose: 'link' })
    await handOver(token, ANA_APPLE, { purpose: 'link', provider: 'apple' })
    const refreshTokens = apple.made.filter((made) => made.startsWith('refresh-'))
    expect(refreshTokens).toHaveLength(1)
    for (const kept of [STRANGER.email, ANA_APPLE.email, ...refreshTokens]) {
      expect(JSON.stringify(flows())).not.toContain(kept)
    }
    expect(
      flows()
        .map((row) => row.proved_subject)
        .sort(),
    ).toEqual([ANA_APPLE.sub, STRANGER.sub].sort())
  })

  it('whose proof ran out or was used during the trip is refused at the finish', async () => {
    const token = await signIn(person(ANA))
    await prove(token)
    const before = whoGetsIn()
    const used = await handOver(token, STRANGER, { purpose: 'link' })
    sqlite.prepare('UPDATE sessions SET proved_at = NULL, proved_provider = NULL, proved_subject = NULL').run()
    expect(await codeOf(await finish(token, used))).toBe('proof_required')

    await prove(token)
    vi.setSystemTime(new Date(NOW.getTime() + 9 * MINUTE + 30_000))
    const expired = await handOver(token, STRANGER, { purpose: 'link' })
    vi.setSystemTime(new Date(NOW.getTime() + 10 * MINUTE + 30_000))
    expect(await codeOf(await finish(token, expired))).toBe('proof_required')
    expect(whoGetsIn()).toEqual(before)
  })
})

describe('somebody who never started a ledger', () => {
  it('proves it is them and deletes their account, and nothing of theirs is left; without the proof they stay', async () => {
    const userId = person(ANA)
    sqlite.prepare('UPDATE users SET welcomed_at = NULL WHERE id = ?').run(userId)
    const token = await signIn(userId)
    const account = (method: 'GET' | 'DELETE') =>
      invokeAsSession(method === 'GET' ? getAccount : deleteAccount, env, {
        method,
        path: '/api/account',
        token,
        headers: sameOrigin,
      })
    const theirs = () => Object.entries(rowsNamed(sqlite, { userId, owner: `u${userId}` })).filter(([, n]) => n > 0)
    expect(theirs()).not.toEqual([])

    expect((await account('GET')).status).toBe(200)
    const before = everything(sqlite)
    const refused = await account('DELETE')
    expect([refused.status, await codeOf(refused)]).toEqual([409, 'proof_required'])
    expect(everything(sqlite)).toEqual(before)

    await prove(token)
    expect((await account('DELETE')).status).toBe(200)
    expect(theirs()).toEqual([])
    expect((await account('GET')).headers.get('WWW-Authenticate')).toBe('Keel-Session-Ended')
  })
})

describe('the two routes', () => {
  it('are signed-in routes: not on the public list, and refused without a session before the database is asked', async () => {
    expect(PUBLIC_ROUTES.filter((route) => route.path.startsWith('/api/account'))).toEqual([])
    world.clearLog()
    for (const answer of [
      await start(null),
      await finish(null, { handover: randomToken(), verifier: randomToken() }),
    ]) {
      expect([answer.status, answer.headers.get('WWW-Authenticate')]).toEqual([401, 'Keel-Session'])
    }
    expect(world.log).toEqual([])
  })

  it('take who is asking from the middleware: no file under /api/account reads a cookie', () => {
    const root = join(import.meta.dirname, '..')
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
    )
    expect(files).toEqual(
      expect.arrayContaining(['index.ts', join('sign-ins', 'start.ts'), join('sign-ins', 'finish.ts')]),
    )
    for (const file of files)
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/['"]cookie['"]|readSession/i)
  })

  it('refuse a request from another origin', async () => {
    const token = await signIn(person(ANA))
    const trip = await handOver(token)
    const kept = flows()
    for (const site of ['cross-site', 'same-site']) {
      const headers = { 'sec-fetch-site': site }
      expect((await start(token, { headers })).status).toBe(403)
      expect((await finish(token, trip, { headers })).status).toBe(403)
    }
    expect(flows()).toEqual(kept)
  })

  it('refuse a body they cannot read, and a made-up hand-over writes nothing', async () => {
    const token = await signIn(person(ANA))
    for (const body of [[], {}, { handover: 'x', verifier: randomToken() }, { handover: randomToken(), verifier: 1 }]) {
      expect((await finish(token, body)).status).toBe(400)
    }
    expect((await finish(token, { handover: randomToken(), verifier: randomToken(), purpose: 'link' })).status).toBe(
      400,
    )
    expect((await finish(token, { handover: randomToken(), verifier: randomToken() })).status).toBe(409)
    expect([flows(), proofs()]).toEqual([[], []])
  })

  it('answer 503 while the provider or the counter’s key is not set, and write nothing', async () => {
    const token = await signIn(person(ANA))
    for (const name of ['GOOGLE_CLIENT_SECRET', 'SIGN_IN_RATE_KEY'] as const) {
      expect((await start(token, { e: { ...env, [name]: '' } })).status, name).toBe(503)
    }
    expect((await start(token, { also: { surface: 'ios' } })).status).toBe(503)
    expect([flows(), attempts()]).toEqual([[], []])
  })

  it('count a start as the person’s, together with the starts from a browser they signed in on', async () => {
    const userId = person(ANA)
    const [token, elsewhere] = [await signIn(userId), await signIn(userId)]
    const mark = await deviceMarkFor(RATE_KEY, userId)
    const marked = await invokeAsSession(publicStart, env, {
      method: 'POST',
      path: '/api/auth/start',
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
      headers: { ...sameOrigin, cookie: `__Host-keel_seen=${mark}` },
    })
    expect(marked.status).toBe(200)
    for (let i = 1; i < PER_KEY_PER_MINUTE; i++) {
      const headers = { 'cf-connecting-ip': `203.0.113.${i}` }
      expect((await start(i % 2 === 0 ? token : elsewhere, { headers })).status).toBe(200)
    }
    const kept = { flows: flows(), attempts: attempts() }
    const refused = await start(token)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('40')
    expect({ flows: flows(), attempts: attempts() }).toEqual(kept)
    expect((await start(await signIn(person(THIEF)))).status).toBe(200)
  })

  it('work for someone with no subscription, and leave the ledger’s revision alone', async () => {
    const token = await signIn(person(ANA))
    await prove(token)
    expect(rows('SELECT * FROM owner_revision')).toEqual([])
    expect(world.log.filter((sql) => /apple_subscriptions/i.test(sql))).toEqual([])
  })

  it('do not exist at the old address: a 404 that reads nothing, signed in or not, with the variable set or not', async () => {
    for (const handler of [postStart, postFinish]) {
      for (const path of [
        '/api/account/sign-ins/start',
        '/api/account/sign-ins/finish',
        '/api/Account/Sign-ins/Start',
      ]) {
        for (const email of [OWNER, false] as const) {
          for (const e of [world.env, env]) {
            world.clearLog()
            const response = await invokeExpenseApiRoute({
              handler,
              repo: createD1ExpenseRepository(e),
              env: e,
              url: `https://expenses.test${path}`,
              method: 'POST',
              body: {},
              email,
            })
            expect([response.status, world.log], path).toEqual([404, []])
          }
        }
      }
    }
  })
})

describe('nothing secret', () => {
  it('reaches a log or an answer, whatever happened', async () => {
    const userId = person(ANA)
    attach(userId, ANA_LATER, 'google')
    const token = await signIn(userId)
    const answers: string[] = []
    const keep = async (response: Response) => void answers.push(await response.text())
    await prove(token)
    await comeBack(await start(token), ANA_LATER)
    await comeBack(await start(token), THIEF)
    await keep(await finish(token, { ...(await handOver(token)), verifier: randomToken() }))
    await keep(await finish(token, await handOver(token, ANA_APPLE, { purpose: 'link', provider: 'apple' })))
    await keep(await finish(token, await publicTrip()))
    await keep(await finish(await signIn(userId), await handOver(token)))
    sqlite.exec('DROP TABLE user_identities')
    const broken = await start(token)
    answers.push(JSON.stringify(broken.body))
    expect(broken.status).toBe(500)
    expect(logged.length).toBeGreaterThan(6)
    const parts = [...secrets, ...[...google.made, ...apple.made].flatMap((made) => [made, ...made.split('.')])]
    for (const text of [...logged, ...answers]) {
      for (const secret of parts) expect(text.includes(secret), text).toBe(false)
      expect(text).not.toContain('@')
    }
  })
})
