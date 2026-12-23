// @vitest-environment node
/**
 * A sign-in started in the iPhone app: where its trip ends, the page there, and the file that lets the app take it. The
 * breaking cases lead: a deployed host never hands anything to a scheme, nothing exists while it is not set up or at the
 * old address, and the hand-over is no use to whoever only reads the address. Apple and Google are stood in for, with
 * keys made in the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Env } from '#functions/_shared/env.ts'
import { iosAppIds } from '#functions/_shared/auth/iosApp.ts'
import { providerKeys } from '#functions/_shared/auth/providers/idTokens.ts'
import { createSession } from '#functions/_shared/auth/sessions.ts'
import { pkceChallenge, randomToken } from '#functions/_shared/auth/signInFlows.ts'
import { createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { SESSION_HOST, invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { createStandInApple, type StandInApple } from '#functions/_shared/testing/standInApple.ts'
import {
  STAND_IN_GOOGLE_CLIENT,
  STAND_IN_GOOGLE_SECRET,
  createStandInGoogle,
  type StandInGoogle,
} from '#functions/_shared/testing/standInGoogle.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequest as associationFile } from '#functions/.well-known/apple-app-site-association.ts'
import { onRequestPost as postConfirmStart } from '#functions/api/account/sign-ins/start.ts'
import { onRequestPost as appleCallback } from '../apple/callback'
import { onRequestGet as googleCallback } from '../google/callback'
import { onRequestPost as postRedeem } from '../redeem'
import { onRequestPost as postStart } from '../start'
import { onRequestGet as getReturn } from './return'

const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))
const APP = 'TESTTEAM01.com.example.keel'
const SECOND_APP = 'TESTTEAM02.com.example.keel-two'
const PERSON = { sub: '100000000000000000001', email: 'new.person@example.com' }
const OTHER = { sub: '100000000000000000002', email: 'someone.else@example.com' }
const FILE = '/.well-known/apple-app-site-association'
const RETURN = '/api/auth/ios/return'

let sqlite: DatabaseSync
let world: World
let env: Env
let google: StandInGoogle
let apple: StandInApple
/** Every console line the code under test wrote. */
let logged: string[]

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  google = await createStandInGoogle(() => new Date())
  apple = await createStandInApple(() => new Date())
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = {
    ...withSessionHost(world.env),
    GOOGLE_CLIENT_ID: STAND_IN_GOOGLE_CLIENT,
    GOOGLE_CLIENT_SECRET: STAND_IN_GOOGLE_SECRET,
    ...apple.settings,
    SIGN_IN_RATE_KEY: crypto.randomUUID(),
    IOS_APP_IDS: APP,
  }
  providerKeys.clear()
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    (input.includes('apple.com') ? apple : google).fetch(input, init),
  )
  logged = []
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

// ---- a trip of the app's, as its page and its sign-in sheet make it ----

type ProviderName = 'google' | 'apple'
interface Trip {
  status: number
  authorizeUrl: URL
  verifier: string
  provider: ProviderName
  host: string
}

async function start({
  provider = 'google',
  host = SESSION_HOST,
  surface = 'ios',
  prove,
  e = env,
}: { provider?: ProviderName; host?: string; surface?: string; prove?: string; e?: Env } = {}): Promise<Trip> {
  const verifier = randomToken()
  const body = { provider, challenge: await pkceChallenge(verifier), surface }
  const response = await invokeAsSession(prove ? postConfirmStart : postStart, e, {
    method: 'POST',
    host,
    path: prove ? '/api/account/sign-ins/start' : '/api/auth/start',
    body: prove ? { ...body, purpose: 'prove' } : body,
    token: prove ?? null,
    headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7' },
  })
  const { authorizeUrl = 'https://none.example' } = await response.json<{ authorizeUrl?: string }>()
  return { status: response.status, authorizeUrl: new URL(authorizeUrl), verifier, provider, host }
}

/** The provider sends the person back with `fields` beside the trip's state, as each of the two does. */
function back(
  trip: Trip,
  fields: Record<string, string>,
  also: { headers?: Record<string, string>; query?: string } = {},
): Promise<Response> {
  const answer = new URLSearchParams({ state: trip.authorizeUrl.searchParams.get('state') ?? '', ...fields }).toString()
  const headers = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', ...also.headers }
  const query = also.query ?? ''
  if (trip.provider === 'google') {
    const path = `/api/auth/google/callback?${answer}${query}`
    return invokeAsSession(googleCallback, env, { host: trip.host, path, headers })
  }
  return invokeAsSession(appleCallback, env, {
    method: 'POST',
    host: trip.host,
    path: `/api/auth/apple/callback${query && `?${query}`}`,
    rawBody: `${answer}${query}`,
    headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
  })
}

const agree = (
  trip: Trip,
  who = PERSON,
  also: Parameters<typeof back>[2] = {},
) => back(trip, { code: (trip.provider === 'google' ? google : apple).consent(trip.authorizeUrl, who) }, also)

const whereTo = (response: Response): string => {
  expect(response.status).toBe(303)
  return response.headers.get('location') ?? ''
}

const redeem = (
  handover: string,
  verifier: string,
) =>
  invokeAsSession(postRedeem, env, {
    method: 'POST',
    path: '/api/auth/redeem',
    body: { handover, verifier },
    headers: { 'sec-fetch-site': 'same-origin' },
  })

const sessions = () => sqlite.prepare('SELECT surface FROM sessions').all()
const CODE = '[A-Za-z0-9_-]{43}'

describe('a trip started in the iPhone app', () => {
  it.each(['google', 'apple'] as const)(
    'from %s ends at the https address of the host it was started on, never at a scheme',
    async (provider) => {
      const location = whereTo(await agree(await start({ provider })))
      expect(location).toMatch(new RegExp(`^https://${SESSION_HOST.replace('.', '\\.')}${RETURN}\\?h=${CODE}$`))
    },
  )

  it('ends there whatever the request says of itself: no header or field moves it', async () => {
    const headers = {
      host: 'localhost',
      'x-forwarded-host': 'localhost',
      'x-forwarded-proto': 'http',
      origin: 'http://localhost',
      referer: 'http://localhost/',
      'user-agent': 'Keel/1.0 (iPhone Simulator)',
    }
    for (const provider of ['google', 'apple'] as const) {
      const query = '&surface=web&return=keel-dev%3A%2Fsigned-in&redirect_uri=http%3A%2F%2Flocalhost'
      const location = whereTo(await agree(await start({ provider }), PERSON, { headers, query }))
      expect(location.startsWith(`https://${SESSION_HOST}${RETURN}?h=`), provider).toBe(true)
    }
  })

  it.each(['localhost', 'localhost:8790', '127.0.0.1:8790', '[::1]'])(
    'on this machine (%s) ends at the development scheme',
    async (host) => {
      env = { ...env, SESSION_HOSTS: 'localhost,127.0.0.1,[::1]' }
      expect(whereTo(await agree(await start({ host })))).toMatch(new RegExp(`^keel-dev:/signed-in\\?h=${CODE}$`))
    },
  )

  it.each(['localhost.keel.example', 'localhost.', 'notlocalhost', '127.0.0.1.keel.example', '127.0.0.2'])(
    'on a host that only looks like this machine (%s) does not',
    async (host) => {
      env = { ...env, SESSION_HOSTS: `${host},localhost` }
      const trip = await start({ host })
      // A trailing dot is no bare hostname, so that host has no sign-in at all.
      if (host.endsWith('.')) return expect(trip.status).toBe(404)
      expect(whereTo(await agree(trip)).startsWith(`https://${host}${RETURN}?h=`)).toBe(true)
    },
  )

  it('from a browser ends in the page as before, on either kind of host', async () => {
    for (const surface of ['web', 'computer']) {
      expect(whereTo(await agree(await start({ surface })))).toMatch(new RegExp(`^/#signed-in=${CODE}$`))
    }
    env = { ...env, SESSION_HOSTS: 'localhost' }
    const local = await start({ surface: 'web', host: 'localhost' })
    expect(whereTo(await agree(local))).toMatch(/^\/#signed-in=/)
  })

  it('brings back why there is no hand-over, so that the sheet closes on that too', async () => {
    const at = (why: string) => `https://${SESSION_HOST}${RETURN}?error=${why}`
    expect(whereTo(await back(await start(), { error: 'access_denied' }))).toBe(at('cancelled'))
    const fromApple = await start({ provider: 'apple' })
    expect(whereTo(await back(fromApple, { error: 'user_cancelled_authorize' }))).toBe(at('cancelled'))
    expect(whereTo(await back(await start(), { code: 'never-issued' }))).toBe(at('failed'))
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('no network')))
    expect(whereTo(await back(await start(), { code: 'x' }))).toBe(at('unavailable'))
  })

  it('that confirms it is the person goes the same way, with or without the right sign-in', async () => {
    const trip = await start()
    const handover = new URL(whereTo(await agree(trip))).searchParams.get('h') ?? ''
    expect((await redeem(handover, trip.verifier)).status).toBe(200)
    const { id } = sqlite.prepare('SELECT id FROM users WHERE email = ?').get(PERSON.email) as { id: number }
    sqlite.prepare('UPDATE users SET welcomed_at = created_at WHERE id = ?').run(id)
    const { token } = await createSession(env.DB, { userId: id, provider: 'google', surface: 'ios' })
    const proven = await agree(await start({ prove: token }))
    expect(whereTo(proven)).toMatch(new RegExp(`^https://.*${RETURN}\\?h=${CODE}$`))
    const wrong = await agree(await start({ prove: token }), OTHER)
    expect(whereTo(wrong)).toBe(`https://${SESSION_HOST}${RETURN}?error=not-first`)
  })

  it('an answer that names no trip goes to the page, since nothing says where it was started', async () => {
    const trip = await start()
    const made = { ...trip, authorizeUrl: new URL(`https://none.example/?state=${randomToken()}`) }
    expect(whereTo(await back(made, { code: 'x' }))).toBe('/#sign-in-error=failed')
  })

  it('makes a session of the app’s only with the verifier: without it, or with another, the hand-over is spent', async () => {
    const stolen = await start()
    const handover = new URL(whereTo(await agree(stolen))).searchParams.get('h') ?? ''
    const without = await invokeAsSession(postRedeem, env, {
      method: 'POST',
      path: '/api/auth/redeem',
      body: { handover },
      headers: { 'sec-fetch-site': 'same-origin' },
    })
    expect(without.status).toBe(400)
    expect((await redeem(handover, randomToken())).status).toBe(401)
    expect((await redeem(handover, stolen.verifier)).status).toBe(401)
    expect(sessions()).toEqual([])

    const own = await start()
    const mine = new URL(whereTo(await agree(own))).searchParams.get('h') ?? ''
    expect((await redeem(mine, own.verifier)).status).toBe(200)
    expect(sessions()).toEqual([{ surface: 'ios' }])
  })

  it('leaves nothing of itself in the log', async () => {
    const trip = await start()
    const location = whereTo(await agree(trip))
    const said = logged.join('\n')
    expect(said).toContain('created')
    for (const secret of [new URL(location).searchParams.get('h') ?? '', trip.verifier, PERSON.email, RETURN]) {
      expect(said).not.toContain(secret)
    }
  })
})

// ---- the two addresses ----

const readReturn = (
  e = env,
  host = SESSION_HOST,
  query = '',
) => invokeAsSession(getReturn, e, { host, path: `${RETURN}${query}` })

/** The file is outside `/api/`, so nothing runs before its function, and it is asked as Pages asks it. */
const readFile = async (
  e: Env = env,
  host = SESSION_HOST,
  method = 'GET',
): Promise<Response> =>
  associationFile({ request: new Request(`https://${host}${FILE}`, { method }), env: e } as unknown as Parameters<
    typeof associationFile
  >[0])

const off: [string, (e: Env) => Env][] = [
  [
    'not set',
    (e) => Object.fromEntries(Object.entries(e).filter(([name]) => name !== 'IOS_APP_IDS')) as unknown as Env,
  ],
  ['empty', (e) => ({ ...e, IOS_APP_IDS: '' })],
  ['blank', (e) => ({ ...e, IOS_APP_IDS: ' , ' })],
  ['no app id', (e) => ({ ...e, IOS_APP_IDS: 'com.example.keel, TESTTEAM01, TESTTEAM01.*, "TESTTEAM01.com.example"' })],
]

describe('while it is not set up', () => {
  it.each(off)('with IOS_APP_IDS %s nothing starts in the app, and neither address is there', async (_, change) => {
    const e = change(env)
    for (const provider of ['google', 'apple'] as const) {
      expect((await start({ provider, e })).status, provider).toBe(503)
    }
    for (const response of [await readReturn(e), await readFile(e)]) {
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Not found' })
    }
    expect(sqlite.prepare('SELECT count(*) AS n FROM sign_in_flows').get()).toEqual({ n: 0 })
    expect((await start({ surface: 'web', e })).status).toBe(200)
  })

  it('a host that is not one of the app’s own sign-in has neither, the old address and a look-alike among them', async () => {
    for (const host of ['old.example', `${SESSION_HOST}.evil.test`, `evil.${SESSION_HOST}`, 'localhost']) {
      expect((await readReturn(env, host)).status, host).toBe(404)
      expect((await readFile(env, host)).status, host).toBe(404)
    }
    const none = { ...env }
    delete none.SESSION_HOSTS
    expect((await readReturn(none)).status).toBe(404)
    const file = await readFile(none)
    expect(file.status).toBe(404)
    expect(file.headers.get('cache-control')).toBe('no-store')
  })
})

describe('the page a trip ends at', () => {
  it('is the same whatever comes with the address, so the hand-over is not read, kept or shown', async () => {
    world.clearLog()
    const plain = await readReturn()
    const handover = randomToken()
    const given = await readReturn(env, SESSION_HOST, `?h=${handover}&error=<script>alert(1)</script>`)
    expect(given.status).toBe(200)
    expect([...given.headers]).toEqual([...plain.headers])
    const html = await given.text()
    expect(html).toBe(await plain.text())
    expect(html).toContain('Go back to the Keel app.')
    expect(given.headers.getSetCookie()).toEqual([])
    expect(world.log).toEqual([])
    expect(logged).toEqual([])
  })

  it('may load only the public pages’ style, run and be framed by nothing, and has nothing that would need to', async () => {
    const response = await readReturn()
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    const html = await response.text()
    expect(html).not.toMatch(/<(script|style|img|form|iframe)|style=|\son\w+=|https?:/i)
    expect(html.match(/<link [^>]*>/g)).toEqual(['<link rel="stylesheet" href="/pages/page.css">'])
    // What the stylesheet loads in turn is on this host too, and is there.
    const css = readFileSync(join(import.meta.dirname, '../../../../public/pages/page.css'), 'utf8')
    const loads = [...css.matchAll(/url\('([^']*)'\)|@import/g)].map(([found, path]) => path ?? found)
    expect(loads).toEqual(['/pages/manrope-latin.woff2'])
    expect(existsSync(join(import.meta.dirname, '../../../../public', loads[0]!))).toBe(true)
  })
})

describe('the association file', () => {
  it('is JSON with a 200 and no redirect, and names exactly the apps of the setting, for the return alone', async () => {
    const response = await readFile({ ...env, IOS_APP_IDS: ` ${APP} ,${SECOND_APP},${APP}` })
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(await response.json()).toEqual({
      applinks: { details: [{ appIDs: [APP, SECOND_APP], components: [{ '/': RETURN }] }] },
      webcredentials: { apps: [APP, SECOND_APP] },
    })
    expect(await (await readFile()).text()).not.toContain(SECOND_APP)
  })

  it('answers a read and nothing else', async () => {
    expect((await readFile(env, SESSION_HOST, 'HEAD')).status).toBe(200)
    for (const method of ['POST', 'PUT', 'DELETE']) {
      expect((await readFile(env, SESSION_HOST, method)).status, method).toBe(404)
    }
  })

  it('leaves out what is no app id, and says in the log how many, once, without naming them', () => {
    const setting = { IOS_APP_IDS: `${APP}, com.example.unprefixed` }
    expect(iosAppIds(setting)).toEqual([APP])
    expect(iosAppIds(setting)).toEqual([APP])
    expect(logged).toEqual(['sign-in: IOS_APP_IDS has 1 that is no app id, ignored'])
    iosAppIds({ IOS_APP_IDS: 'one, two' })
    expect(logged[1]).toBe('sign-in: IOS_APP_IDS has 2 that are no app id, ignored')
  })
})
