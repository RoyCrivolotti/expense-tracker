// @vitest-environment node
/**
 * Starting a sign-in and taking the provider's answer, through the real middleware over the real migrations, against a
 * stand-in Google and Apple: a `fetch` double that serves their key sets and token endpoints, with keys made in the
 * test and every token signed here. These tests read the flow row; redeeming the hand-over is `redeem.integration.test.ts`.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import { createIdp, type Idp } from '#functions/_shared/testing/accessIdp.ts'
import { testAppleKey } from '#functions/_shared/testing/appleTesting.ts'
import { createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { SESSION_HOST, invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { createSession } from '#functions/_shared/auth/sessions.ts'
import { PUBLIC_ROUTES } from '#functions/_shared/auth/publicRoutes.ts'
import { APPLE_KEY_SET_URL, GOOGLE_KEY_SET_URL, providerKeys } from '#functions/_shared/auth/providers/idTokens.ts'
import { APPLE_TOKEN_URL, GOOGLE_TOKEN_URL } from '#functions/_shared/auth/providers/providerCalls.ts'
import { APPLE_AUTHORIZE_URL, GOOGLE_AUTHORIZE_URL } from '#functions/_shared/auth/providers/authorizeUrl.ts'
import { LANE_TOTAL_PER_MINUTE, PER_KEY_PER_MINUTE, minuteOf } from '#functions/_shared/auth/rateCounter.ts'
import { hashOf, pkceChallenge, randomToken } from '#functions/_shared/auth/signInFlows.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postStart } from './start'
import { onRequestGet as getWays } from './ways'
import { onRequestGet as googleCallback } from './google/callback'
import { onRequestPost as appleCallback } from './apple/callback'
import { onRequestGet as getReference } from '../expenses/reference'

/** A fixed moment, 20 seconds into a minute, so nothing depends on today's date. */
const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))
const GOOGLE_CLIENT = 'test-client.apps.example'
const SERVICES_ID = 'com.example.keel.web'
const CARRIED = 'owner@example.com'
const PERSON = { sub: '100000000000000000001', email: 'new.person@example.com' }
const APPLE_PERSON = { sub: '000001.test.0001', email: 'hidden.relay@example.com' }
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
const GOOGLE_SECRET = ['google', 'client', 'secret', 'for', 'tests'].join('-')
const RATE_KEY = ['rate', 'key', 'for', 'tests'].join('-')
const REFRESH = ['refresh', 'token', 'from', 'apple'].join('.')

let google: Idp
let apple: Idp
let applePem: string

beforeAll(async () => {
  google = await createIdp('google-key-1')
  apple = await createIdp('apple-key-1')
  applePem = (await testAppleKey()).pem
})

let sqlite: DatabaseSync
let world: World
let env: Env

/** Every console line the code under test wrote. */
let logged: string[]
/** Everything that must never reach a log or a body: codes, states, nonces, verifiers, tokens, addresses. */
let secrets: string[]

interface Sent {
  url: string
  form: Record<string, string>
}
/** Every request the server made to a provider. */
let sent: Sent[]

/** What the stand-in provider remembers of a code it issued. */
interface Issued {
  provider: 'google' | 'apple'
  nonce: string
  challenge: string | null
  claims: Record<string, unknown>
}
let issued: Map<string, Issued>
/** Replaces the stand-in token endpoint's answer, for a test that needs it to fail. */
let tokenEndpoint:
  | ((
      provider: 'google' | 'apple',
      form: Record<string, string>,
    ) => Promise<Response>)
  | null

const json = (
  value: unknown,
  status = 200,
) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

async function standInTokenEndpoint(
  provider: 'google' | 'apple',
  form: Record<string, string>,
): Promise<Response> {
  const code = issued.get(form.code ?? '')
  if (code === undefined || code.provider !== provider) return json({ error: 'invalid_grant' }, 400)
  if (provider === 'google') {
    if (form.client_secret !== GOOGLE_SECRET || form.client_id !== GOOGLE_CLIENT) return json({ error: 'x' }, 401)
    if ((await pkceChallenge(form.code_verifier ?? '')) !== code.challenge) return json({ error: 'invalid_grant' }, 400)
  } else if (form.client_id !== SERVICES_ID || (form.client_secret ?? '').split('.').length !== 3) {
    return json({ error: 'invalid_client' }, 400)
  }
  issued.delete(form.code as string)
  const at = Math.floor(NOW.getTime() / 1000)
  const idToken =
    provider === 'google'
      ? await google.sign({
          iss: 'https://accounts.google.com',
          aud: GOOGLE_CLIENT,
          azp: GOOGLE_CLIENT,
          email_verified: true,
          nonce: code.nonce,
          iat: at - 5,
          exp: at + 3600,
          ...code.claims,
        })
      : await apple.sign({
          iss: 'https://appleid.apple.com',
          aud: SERVICES_ID,
          email_verified: 'true',
          is_private_email: 'true',
          nonce: code.nonce,
          nonce_supported: true,
          iat: at - 5,
          exp: at + 600,
          ...code.claims,
        })
  secrets.push(...idToken.split('.'))
  return json(provider === 'google' ? { id_token: idToken } : { id_token: idToken, refresh_token: REFRESH })
}

const fakeFetch = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => {
  const url = input instanceof Request ? input.url : input.toString()
  const form = Object.fromEntries(init?.body instanceof URLSearchParams ? init.body : [])
  sent.push({ url, form })
  if (url === GOOGLE_KEY_SET_URL) return json(await google.certs())
  if (url === APPLE_KEY_SET_URL) return json(await apple.certs())
  const provider = url === GOOGLE_TOKEN_URL ? 'google' : url === APPLE_TOKEN_URL ? 'apple' : null
  if (provider === null) throw new Error(`the test has no stand-in for ${url}`)
  if (form.code_verifier) secrets.push(form.code_verifier)
  if (form.client_secret) secrets.push(...form.client_secret.split('.'))
  return tokenEndpoint ? tokenEndpoint(provider, form) : standInTokenEndpoint(provider, form)
}

const settings = () => ({
  GOOGLE_CLIENT_ID: GOOGLE_CLIENT,
  GOOGLE_CLIENT_SECRET: GOOGLE_SECRET,
  APPLE_SERVICES_ID: SERVICES_ID,
  APPLE_TEAM_ID: 'TESTTEAM01',
  APPLE_KEY_ID: 'TESTKEY001',
  APPLE_PRIVATE_KEY: applePem,
  SIGN_IN_RATE_KEY: RATE_KEY,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = { ...withSessionHost(world.env), ...settings() }
  logged = []
  secrets = [PERSON.email, APPLE_PERSON.email, CARRIED, REFRESH, GOOGLE_SECRET, RATE_KEY]
  sent = []
  issued = new Map()
  tokenEndpoint = null
  providerKeys.clear()
  vi.stubGlobal('fetch', fakeFetch)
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

// ---- the page's side, the provider's side, and the server's tables ----

interface Started {
  status: number
  authorizeUrl: URL | null
  state: string
  nonce: string
  verifier: string
  body: unknown
}

async function start(
  provider: 'google' | 'apple' = 'google',
  options: { address?: string | null; body?: Record<string, unknown>; headers?: Record<string, string>; e?: Env } = {},
): Promise<Started> {
  const verifier = randomToken()
  const challenge = await pkceChallenge(verifier)
  secrets.push(verifier, challenge)
  const address = options.address === undefined ? '203.0.113.7' : options.address
  const response = await invokeAsSession(postStart, options.e ?? env, {
    method: 'POST',
    path: '/api/auth/start',
    body: options.body ?? { provider, challenge, surface: 'web' },
    headers: {
      'sec-fetch-site': 'same-origin',
      ...(address === null ? {} : { 'cf-connecting-ip': address }),
      ...options.headers,
    },
  })
  const body: unknown = await response.json()
  const authorizeUrl = response.status === 200 ? new URL((body as { authorizeUrl: string }).authorizeUrl) : null
  const state = authorizeUrl?.searchParams.get('state') ?? ''
  const nonce = authorizeUrl?.searchParams.get('nonce') ?? ''
  if (state) secrets.push(state, nonce)
  return { status: response.status, authorizeUrl, state, nonce, verifier, body }
}

/** The person signs in at the stand-in provider, which hands back a code for this trip. */
function consent(
  trip: Started,
  claims: Record<string, unknown> = {},
): string {
  const url = trip.authorizeUrl as URL
  const provider = url.origin === new URL(GOOGLE_AUTHORIZE_URL).origin ? 'google' : 'apple'
  const code = `code-${crypto.randomUUID()}`
  const who = provider === 'google' ? PERSON : APPLE_PERSON
  issued.set(code, {
    provider,
    nonce: url.searchParams.get('nonce') ?? '',
    challenge: url.searchParams.get('code_challenge'),
    claims: { sub: who.sub, email: who.email, ...claims },
  })
  secrets.push(code)
  return code
}

const callbackHeaders = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }

function backFromGoogle(
  query: Record<string, string> | string,
  e = env,
): Promise<Response> {
  const search = typeof query === 'string' ? query : new URLSearchParams(query).toString()
  return invokeAsSession(googleCallback, e, {
    path: `/api/auth/google/callback?${search}`,
    headers: callbackHeaders,
  })
}

function backFromApple(
  form: Record<string, string> | string,
  options: { contentType?: string; e?: Env; path?: string; method?: string } = {},
): Promise<Response> {
  return invokeAsSession(appleCallback, options.e ?? env, {
    method: options.method ?? 'POST',
    path: options.path ?? '/api/auth/apple/callback',
    rawBody: typeof form === 'string' ? form : new URLSearchParams(form).toString(),
    headers: {
      ...callbackHeaders,
      'content-type': options.contentType ?? 'application/x-www-form-urlencoded',
      origin: 'https://appleid.apple.com',
    },
  })
}

/** A Google sign-in from start to the callback's answer. */
async function signInWithGoogle(claims: Record<string, unknown> = {}): Promise<{ trip: Started; response: Response }> {
  const trip = await start('google')
  const response = await backFromGoogle({ code: consent(trip, claims), state: trip.state })
  return { trip, response }
}

const flows = () => sqlite.prepare('SELECT * FROM sign_in_flows').all() as Array<Record<string, unknown>>
const users = () => sqlite.prepare('SELECT * FROM users ORDER BY id').all() as Array<Record<string, unknown>>
const identities = () => sqlite.prepare('SELECT * FROM user_identities').all() as Array<Record<string, unknown>>
const attempts = () => sqlite.prepare('SELECT * FROM sign_in_attempts ORDER BY who').all()
const everything = () => ({ flows: flows(), users: users(), identities: identities(), attempts: attempts() })
const toProviders = () => sent.filter((request) => request.url === GOOGLE_TOKEN_URL || request.url === APPLE_TOKEN_URL)

/** `e` with one setting left out, as it is when it was never set. */
function without(
  e: Env,
  name: keyof Env,
): Env {
  return Object.fromEntries(Object.entries(e).filter(([key]) => key !== name)) as unknown as Env
}

const ANY_ANSWER =
  /^\/#(signed-in=[A-Za-z0-9_-]{43}|sign-in-error=(cancelled|failed|unavailable|different-account|needs-help))$/

/** Where a callback sent the person, after checking it is one of the constant addresses on this host. */
function landing(response: Response): string {
  expect(response.status).toBe(303)
  const location = response.headers.get('Location') ?? ''
  expect(location).toMatch(ANY_ANSWER)
  return location
}

const handoverOf = (response: Response) => landing(response).replace('/#signed-in=', '')

// ---- the tests ----

describe('a Google sign-in', () => {
  it('starts a trip to Google with this flow’s state, nonce and PKCE challenge, storing only the state’s hash', async () => {
    const trip = await start('google')
    expect(trip.status).toBe(200)
    const url = trip.authorizeUrl as URL
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_AUTHORIZE_URL)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: GOOGLE_CLIENT,
      redirect_uri: `https://${SESSION_HOST}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email',
      state: trip.state,
      nonce: trip.nonce,
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as unknown,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    })
    const [row] = flows()
    expect(row).toMatchObject({
      state_hash: await hashOf(trip.state),
      mode: 'sign-in',
      provider: 'google',
      surface: 'web',
      phase: 'started',
      nonce: trip.nonce,
      challenge: await pkceChallenge(trip.verifier),
      created_at: NOW.toISOString(),
      expires_at: new Date(NOW.getTime() + 10 * 60_000).toISOString(),
    })
    expect(await pkceChallenge(row?.pkce_verifier as string)).toBe(url.searchParams.get('code_challenge'))
    expect(JSON.stringify(flows())).not.toContain(trip.state)
  })

  it('comes back with a hand-over for a new person, whose first sign-in this is', async () => {
    const { trip, response } = await signInWithGoogle()
    const handover = handoverOf(response)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(await response.text()).toBe('')

    const person = users().at(-1) as { id: number; email: string }
    expect(person.email).toBe(PERSON.email)
    expect(identities()).toEqual([
      expect.objectContaining({ provider: 'google', subject: PERSON.sub, user_id: person.id, is_first: 1 }),
    ])
    expect(flows()).toEqual([
      expect.objectContaining({
        state_hash: await hashOf(trip.state),
        mode: 'sign-in',
        phase: 'returned',
        resolved_user_id: person.id,
        handover_hash: await hashOf(handover),
        pkce_verifier: null,
        challenge: await pkceChallenge(trip.verifier),
        expires_at: new Date(NOW.getTime() + 2 * 60_000).toISOString(),
      }),
    ])
  })

  it('a second time finds the same person, and creates nobody', async () => {
    await signInWithGoogle()
    const before = users().length
    const { response } = await signInWithGoogle({ email: 'changed@example.com' })
    handoverOf(response)
    expect(users()).toHaveLength(before)
    expect(new Set(flows().map((row) => row.resolved_user_id))).toEqual(new Set([users().at(-1)?.id]))
  })

  it('sends the PKCE verifier to Google’s token endpoint and nowhere else', async () => {
    const { trip, response } = await signInWithGoogle()
    const handover = handoverOf(response)
    const [exchange] = toProviders()
    const verifier = exchange?.form.code_verifier as string
    expect(exchange?.url).toBe(GOOGLE_TOKEN_URL)
    expect(await pkceChallenge(verifier)).toBe(trip.authorizeUrl?.searchParams.get('code_challenge'))
    const elsewhere = sent.filter((request) => request !== exchange)
    expect(JSON.stringify(elsewhere)).not.toContain(verifier)
    expect(trip.authorizeUrl?.toString()).not.toContain(verifier)
    expect(JSON.stringify(trip.body)).not.toContain(verifier)
    expect(handover).not.toContain(verifier)
    expect(logged.join('\n')).not.toContain(verifier)
    expect(JSON.stringify(flows())).not.toContain(verifier)
  })

  it('cancelled at Google: the trip is deleted and the page told so, and Google is not called', async () => {
    const trip = await start('google')
    expect(landing(await backFromGoogle({ error: 'access_denied', state: trip.state }))).toBe(
      '/#sign-in-error=cancelled',
    )
    expect(flows()).toEqual([])
    expect(sent).toEqual([])
  })

  it('any other error from Google is a failed sign-in', async () => {
    const trip = await start('google')
    expect(landing(await backFromGoogle({ error: 'server_error', state: trip.state }))).toBe('/#sign-in-error=failed')
    expect(flows()).toEqual([])
  })
})

describe('an Apple sign-in', () => {
  it('starts a trip to Apple that asks for a form post and the address, with no PKCE', async () => {
    const trip = await start('apple')
    const url = trip.authorizeUrl as URL
    expect(`${url.origin}${url.pathname}`).toBe(APPLE_AUTHORIZE_URL)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: SERVICES_ID,
      redirect_uri: `https://${SESSION_HOST}/api/auth/apple/callback`,
      response_type: 'code',
      scope: 'email',
      response_mode: 'form_post',
      state: trip.state,
      nonce: trip.nonce,
    })
    expect(flows()[0]).toMatchObject({ provider: 'apple', pkce_verifier: null })
  })

  it('comes back by a form posted from Apple’s site, and ignores the id_token and user fields Apple posts', async () => {
    const trip = await start('apple')
    // A token that names someone else, signed by Apple's own key: if the server read this field, the person would be
    // the one it names.
    const posted = await apple.sign({ sub: 'someone-else', email: 'someone.else@example.com', nonce: trip.nonce })
    secrets.push(...posted.split('.'))
    const response = await backFromApple({
      code: consent(trip),
      state: trip.state,
      id_token: posted,
      user: JSON.stringify({ email: 'someone.else@example.com', name: { firstName: 'Some' } }),
    })
    handoverOf(response)
    expect(identities()).toEqual([
      expect.objectContaining({
        provider: 'apple',
        subject: APPLE_PERSON.sub,
        email: APPLE_PERSON.email,
        email_is_relay: 1,
        apple_team_id: 'TESTTEAM01',
        apple_refresh_token: REFRESH,
        is_first: 1,
      }),
    ])
    expect(JSON.stringify(everything())).not.toContain('someone')
    expect(toProviders().map((request) => Object.keys(request.form).sort())).toEqual([
      ['client_id', 'client_secret', 'code', 'grant_type', 'redirect_uri'],
    ])
  })

  it('cancelled at Apple: the trip is deleted and the page told so', async () => {
    const trip = await start('apple')
    expect(landing(await backFromApple({ error: 'user_cancelled_authorize', state: trip.state }))).toBe(
      '/#sign-in-error=cancelled',
    )
    expect(flows()).toEqual([])
    expect(sent).toEqual([])
  })

  it('a form that is not form-encoded, too large, or gives a field twice is a failed sign-in that reads nothing', async () => {
    const trip = await start('apple')
    const code = consent(trip)
    world.clearLog()
    for (const response of [
      await backFromApple(`code=${code}&state=${trip.state}`, { contentType: 'text/plain' }),
      await backFromApple(`code=${code}&state=${trip.state}&pad=${'x'.repeat(20_000)}`),
      await backFromApple(`code=${code}&state=${trip.state}&state=${trip.state}`),
    ]) {
      expect(landing(response)).toBe('/#sign-in-error=failed')
    }
    expect(world.log).toEqual([])
    expect(flows()[0]).toMatchObject({ phase: 'started' })
  })
})

describe('a callback whose state the server does not hold', () => {
  it('reads once, writes nothing and calls no provider', async () => {
    await start('google')
    const before = everything()
    for (const [answer, name] of [
      [() => backFromGoogle({ code: 'made-up', state: randomToken() }), 'google'],
      [() => backFromApple({ code: 'made-up', state: randomToken() }), 'apple'],
    ] as const) {
      world.clearLog()
      expect(landing(await answer()), name).toBe('/#sign-in-error=failed')
      expect(world.log, name).toHaveLength(1)
    }
    expect(everything()).toEqual(before)
    expect(sent).toEqual([])
  })

  it('that is not even a state’s shape, or is missing or doubled, reads nothing at all', async () => {
    const trip = await start('google')
    world.clearLog()
    for (const query of [
      { code: 'made-up', state: 'short' },
      { code: 'made-up' },
      `code=made-up&state=${trip.state}&state=${trip.state}`,
    ]) {
      expect(landing(await backFromGoogle(query))).toBe('/#sign-in-error=failed')
    }
    expect(world.log).toEqual([])
    expect(sent).toEqual([])
  })

  it('used once already: the second arrival claims nothing and calls no provider', async () => {
    const trip = await start('google')
    const code = consent(trip)
    handoverOf(await backFromGoogle({ code, state: trip.state }))
    const before = everything()
    sent = []
    expect(landing(await backFromGoogle({ code, state: trip.state }))).toBe('/#sign-in-error=failed')
    expect(everything()).toEqual(before)
    expect(sent).toEqual([])
  })

  it('over ten minutes old: refused without calling the provider', async () => {
    const trip = await start('google')
    vi.setSystemTime(NOW.getTime() + 10 * 60_000)
    expect(landing(await backFromGoogle({ code: consent(trip), state: trip.state }))).toBe('/#sign-in-error=failed')
    expect(sent).toEqual([])
    expect(users().filter((row) => row.email === PERSON.email)).toEqual([])
  })

  it('started for the other provider: a Google state at Apple’s callback, and the reverse, claims nothing', async () => {
    const toGoogle = await start('google')
    const toApple = await start('apple')
    expect(landing(await backFromApple({ code: consent(toGoogle), state: toGoogle.state }))).toBe(
      '/#sign-in-error=failed',
    )
    expect(landing(await backFromGoogle({ code: consent(toApple), state: toApple.state }))).toBe(
      '/#sign-in-error=failed',
    )
    expect(flows().map((row) => row.phase)).toEqual(['started', 'started'])
    expect(sent).toEqual([])
  })
})

describe('the provider’s answer', () => {
  it('an ID token for another nonce is refused, the trip deleted and nobody created', async () => {
    const before = users().length
    const { response } = await signInWithGoogle({ nonce: 'another-flows-nonce' })
    expect(landing(response)).toBe('/#sign-in-error=failed')
    expect(flows()).toEqual([])
    expect(users()).toHaveLength(before)
    expect(logged.join('\n')).toContain('nonce does not match')
  })

  it('a code the token endpoint refuses is a failed sign-in; one it cannot answer is "unavailable"', async () => {
    for (const [status, why] of [
      [400, 'failed'],
      [500, 'unavailable'],
    ] as const) {
      tokenEndpoint = () => Promise.resolve(json({ error: 'invalid_grant' }, status))
      const trip = await start('google')
      expect(landing(await backFromGoogle({ code: consent(trip), state: trip.state })), String(status)).toBe(
        `/#sign-in-error=${why}`,
      )
    }
    expect(flows()).toEqual([])
  })

  it('a code missing or longer than any code is refused before the provider is called', async () => {
    for (const code of ['', 'x'.repeat(2049)]) {
      const trip = await start('google')
      expect(landing(await backFromGoogle({ code, state: trip.state }))).toBe('/#sign-in-error=failed')
    }
    expect(flows()).toEqual([])
    expect(sent).toEqual([])
  })

  it('a provider no longer configured when the person comes back is "unavailable"', async () => {
    const trip = await start('google')
    const code = consent(trip)
    const unset = { ...env, GOOGLE_CLIENT_SECRET: '' }
    expect(landing(await backFromGoogle({ code, state: trip.state }, unset))).toBe('/#sign-in-error=unavailable')
    expect(flows()).toEqual([])
  })

  it('a database failure after the claim is a failed sign-in, logged without detail, and the trip is let go', async () => {
    const trip = await start('google')
    const code = consent(trip)
    sqlite.exec('CREATE TRIGGER no_people BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, "no"); END')
    expect(landing(await backFromGoogle({ code, state: trip.state }))).toBe('/#sign-in-error=failed')
    expect(flows()).toEqual([])
    expect(logged.some((line) => line.includes('sign-in: the callback failed'))).toBe(true)
  })

  it('cannot change the trip’s mode: anything the callback is sent beside code and state is not read', async () => {
    const trip = await start('google')
    const response = await backFromGoogle({
      code: consent(trip),
      state: trip.state,
      mode: 'link',
      redirect_uri: 'https://evil.test/',
      return_to: 'https://evil.test/',
    })
    expect(landing(response)).toMatch(/^\/#signed-in=/)
    expect(flows()[0]).toMatchObject({ mode: 'sign-in', phase: 'returned' })
    expect(toProviders()[0]?.form.redirect_uri).toBe(`https://${SESSION_HOST}/api/auth/google/callback`)
  })

  it('refuses a trip stored for something else, or for a person it does not name, before the provider is called', async () => {
    for (const mode of ['link', 'prove', 'anything']) {
      const trip = await start('google')
      sqlite.prepare('UPDATE sign_in_flows SET mode = ?').run(mode)
      expect(landing(await backFromGoogle({ code: consent(trip), state: trip.state }))).toBe('/#sign-in-error=failed')
      expect(flows(), mode).toEqual([])
    }
    expect(sent).toEqual([])
  })

  it('a Google address that is a carried-over ledger’s is refused with "needs-help", and nobody is created', async () => {
    const before = { users: users(), identities: identities() }
    for (const email of [CARRIED, ' Owner@EXAMPLE.com']) {
      const { response } = await signInWithGoogle({ sub: `sub-${email.length}`, email })
      expect(landing(response), email).toBe('/#sign-in-error=needs-help')
    }
    expect({ users: users(), identities: identities() }).toEqual(before)
    expect(flows()).toEqual([])
  })

  it('a carried-over Workspace address claims its ledger once; another account with it is then "different-account"', async () => {
    const carried = users().find((row) => row.legacy_owner === CARRIED) as Record<string, unknown>
    const before = users()
    const claimed = await signInWithGoogle({ sub: 'workspace-owner', email: CARRIED, hd: 'example.com' })
    expect(landing(claimed.response)).toMatch(/^\/#signed-in=/)
    expect(flows()[0]).toMatchObject({ resolved_user_id: carried.id })
    expect(identities()).toEqual([
      expect.objectContaining({ provider: 'google', subject: 'workspace-owner', user_id: carried.id, is_first: 1 }),
    ])
    expect(
      logged.some((line) => line.includes('"outcome":"claimed"') && line.includes(`"user":${String(carried.id)}`)),
    ).toBe(true)

    const other = await signInWithGoogle({ sub: 'someone-else', email: CARRIED, hd: 'example.com' })
    expect(landing(other.response)).toBe('/#sign-in-error=different-account')
    expect(identities()).toHaveLength(1)
    expect(users()).toEqual(before)
    expect(logged.some((line) => line.includes('"outcome":"different-account"'))).toBe(true)
  })

  it('a carried-over address Google has not verified claims nothing and creates nobody', async () => {
    const before = { users: users(), identities: identities() }
    const { response } = await signInWithGoogle({ email: CARRIED, hd: 'example.com', email_verified: false })
    expect(landing(response)).toBe('/#sign-in-error=failed')
    expect({ users: users(), identities: identities() }).toEqual(before)
  })

  it('an Apple address that is a carried-over ledger’s signs in as a new person, and the ledger is left alone', async () => {
    const carried = users().find((row) => row.legacy_owner === CARRIED)
    const trip = await start('apple')
    const fromApple = await backFromApple({
      code: consent(trip, { email: CARRIED, is_private_email: 'false' }),
      state: trip.state,
    })
    expect(landing(fromApple)).toMatch(/^\/#signed-in=/)
    const created = users().at(-1) as Record<string, unknown>
    expect(created).toMatchObject({ legacy_owner: null, email: CARRIED, welcomed_at: null })
    expect(flows()[0]).toMatchObject({ resolved_user_id: created.id })
    expect(identities()).toEqual([expect.objectContaining({ provider: 'apple', user_id: created.id, is_first: 1 })])
    expect(users().find((row) => row.legacy_owner === CARRIED)).toEqual(carried)
  })
})

describe('where a callback sends the person', () => {
  it('is always one of the constant addresses on this host, whatever happened', async () => {
    const locations = new Set<string>()
    const trip = await start('google')
    for (const response of [
      await backFromGoogle({ code: consent(trip), state: trip.state, redirect_uri: 'https://evil.test/' }),
      await backFromGoogle({ code: 'made-up', state: randomToken(), next: '//evil.test' }),
      await backFromApple({ error: 'user_cancelled_authorize', state: randomToken() }),
    ]) {
      locations.add(landing(response).replace(/=[A-Za-z0-9_-]{43}$/, '=<code>'))
    }
    expect([...locations].sort()).toEqual(['/#sign-in-error=failed', '/#signed-in=<code>'])
  })
})

describe('nothing secret', () => {
  it('reaches a log, an answer’s body or the flow table as it is', async () => {
    const bodies: string[] = []
    const google1 = await signInWithGoogle()
    bodies.push(await google1.response.text())
    const handover = handoverOf(google1.response)
    const trip = await start('apple')
    const fromApple = await backFromApple({ code: consent(trip), state: trip.state })
    bodies.push(await fromApple.text())
    const failing = await start('google')
    bodies.push(await (await backFromGoogle({ code: consent(failing), state: randomToken() })).text())
    bodies.push(await (await backFromGoogle({ error: 'access_denied', state: failing.state })).text())

    expect(logged.length).toBeGreaterThan(0)
    const log = logged.join('\n')
    for (const secret of [...secrets, handover, handoverOf(fromApple)]) {
      expect(log).not.toContain(secret)
      expect(bodies.join('')).not.toContain(secret)
    }
    for (const state of [google1.trip.state, trip.state, failing.state, handover]) {
      expect(JSON.stringify(flows())).not.toContain(state)
    }
    expect(logged.some((line) => line.includes('"outcome":"created"') && line.includes('"user"'))).toBe(true)
  })
})

describe('starting a sign-in', () => {
  it('needs no session, and answers on a session host only', async () => {
    expect((await start('google')).status).toBe(200)
    const unset = without(env, 'SESSION_HOSTS')
    world.clearLog()
    expect((await start('google', { e: unset })).status).toBe(404)
    expect(world.log).toEqual([])
  })

  it('from another origin, or as a form, is refused before anything is read', async () => {
    world.clearLog()
    for (const site of ['cross-site', 'same-site']) {
      expect((await start('google', { headers: { 'sec-fetch-site': site } })).status, site).toBe(403)
    }
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const response = await invokeAsSession(postStart, env, {
        method: 'POST',
        path: '/api/auth/start',
        rawBody: 'provider=google',
        headers: { 'content-type': type, 'sec-fetch-site': 'same-origin' },
      })
      expect(response.status, type).toBe(415)
    }
    expect(world.log).toEqual([])
    expect(flows()).toEqual([])
  })

  it('refuses a mode, or any field but provider, challenge and surface, and writes nothing', async () => {
    const challenge = await pkceChallenge(randomToken())
    for (const mode of ['sign-in', 'link', 'prove']) {
      const refused = await start('google', { body: { provider: 'google', challenge, surface: 'web', mode } })
      expect(refused.status, mode).toBe(400)
      expect(refused.body).toEqual({ error: 'Unknown field: mode' })
    }
    expect((await start('google', { body: { provider: 'google', challenge, surface: 'web', userId: 1 } })).status).toBe(
      400,
    )
    expect(everything()).toMatchObject({ flows: [], attempts: [] })
  })

  it('refuses a body it cannot read, a provider or surface it does not know, and a challenge of the wrong shape', async () => {
    const challenge = await pkceChallenge(randomToken())
    for (const body of [
      ['not', 'an', 'object'],
      { provider: 'github', challenge, surface: 'web' },
      { provider: 'google', challenge, surface: 'android' },
      { provider: 'google', challenge, surface: 'Computer' },
      { provider: 'google', challenge, surface: 'toString' },
      { provider: 'google', challenge, surface: ['computer'] },
      { provider: 'google', challenge: 'short', surface: 'web' },
      { provider: 'google', surface: 'web' },
    ]) {
      expect((await start('google', { body: body as Record<string, unknown> })).status, JSON.stringify(body)).toBe(400)
    }
    expect(everything()).toMatchObject({ flows: [], attempts: [] })
  })

  it('answers 503 naming the missing setting, and writes nothing, while a provider or the rate key is not set', async () => {
    const cases: Array<[Env, 'google' | 'apple', string]> = [
      [{ ...env, GOOGLE_CLIENT_SECRET: '' }, 'google', 'GOOGLE_CLIENT_SECRET'],
      [without(env, 'APPLE_KEY_ID'), 'apple', 'APPLE_KEY_ID'],
      [{ ...env, SIGN_IN_RATE_KEY: ' ' }, 'google', 'SIGN_IN_RATE_KEY'],
    ]
    for (const [unsetEnv, provider, name] of cases) {
      const refused = await start(provider, { e: unsetEnv })
      expect(refused.status, name).toBe(503)
      expect(JSON.stringify(refused.body), name).toContain(name)
    }
    const fromPhone = await start('google', {
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'ios' },
    })
    expect(fromPhone.status).toBe(503)
    expect(JSON.stringify(fromPhone.body)).toContain('IOS_APP_IDS')
    expect(everything()).toMatchObject({ flows: [], attempts: [] })
  })

  it('deletes trips past their time, on the first start of a minute', async () => {
    const old = await start('google')
    const late = await start('apple')
    sqlite.prepare("UPDATE sign_in_flows SET expires_at = '2027-01-04T09:30:20.000Z' WHERE provider = 'google'").run()
    vi.setSystemTime(NOW.getTime() + 60_000)
    await start('google')
    expect(flows().map((row) => row.state_hash)).not.toContain(await hashOf(old.state))
    expect(flows().map((row) => row.state_hash)).toContain(await hashOf(late.state))
  })
})

describe('how often a sign-in can start', () => {
  it(`counts every address in one IPv6 /64 as one: the ${PER_KEY_PER_MINUTE + 1}th start is a 429 that writes nothing`, async () => {
    for (let i = 1; i <= PER_KEY_PER_MINUTE; i += 1) {
      expect((await start('google', { address: `2001:db8:a:b::${i.toString(16)}` })).status).toBe(200)
    }
    const before = everything()
    const refused = await invokeAsSession(postStart, env, {
      method: 'POST',
      path: '/api/auth/start',
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
      headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '2001:db8:a:b:ffff::1' },
    })
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('40')
    expect(everything()).toEqual(before)
    expect((await start('google', { address: '2001:db8:a:c::1' })).status).toBe(200)
  })

  it('stops a flood from many /64s at the lane’s total with a 429, never a 503', async () => {
    sqlite
      .prepare("INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES ('start:new', '*', ?, ?)")
      .run(minuteOf(NOW), LANE_TOTAL_PER_MINUTE - 1)
    expect((await start('google', { address: '2001:db8:1::1' })).status).toBe(200)
    for (let i = 2; i < 6; i += 1) {
      expect((await start('google', { address: `2001:db8:${i}::1` })).status).toBe(429)
    }
    expect(flows()).toHaveLength(1)
  })

  it(`lets exactly ${PER_KEY_PER_MINUTE} in when fifty starts from one /64 arrive at once`, async () => {
    const trips = await Promise.all(
      Array.from({ length: 50 }, (_, i) => start('google', { address: `2001:db8:a:b::${(i + 1).toString(16)}` })),
    )
    expect(trips.filter((trip) => trip.status === 200)).toHaveLength(PER_KEY_PER_MINUTE)
    expect(trips.filter((trip) => trip.status === 429)).toHaveLength(50 - PER_KEY_PER_MINUTE)
    expect(flows()).toHaveLength(PER_KEY_PER_MINUTE)
  })

  it('lets exactly the rest of the lane in when fifty starts from fifty /64s arrive at once', async () => {
    sqlite
      .prepare("INSERT INTO sign_in_attempts (bucket, who, minute, n) VALUES ('start:new', '*', ?, ?)")
      .run(minuteOf(NOW), LANE_TOTAL_PER_MINUTE - 3)
    const trips = await Promise.all(
      Array.from({ length: 50 }, (_, i) => start('google', { address: `2001:db8:${(i + 1).toString(16)}::1` })),
    )
    expect(trips.filter((trip) => trip.status === 200)).toHaveLength(3)
    expect(trips.filter((trip) => trip.status === 429)).toHaveLength(47)
    expect(flows()).toHaveLength(3)
  })

  it('counts a start with no address under one shared key, not under none', async () => {
    for (let i = 0; i < PER_KEY_PER_MINUTE; i += 1) expect((await start('google', { address: null })).status).toBe(200)
    expect((await start('google', { address: null })).status).toBe(429)
    expect((await start('google', { address: 'garbage' })).status).toBe(429)
    expect((await start('google', { address: '198.51.100.1' })).status).toBe(200)
  })

  it('stores a keyed hash of the address block, never the address', async () => {
    await start('google', { address: '2001:db8:a:b::1' })
    const stored = JSON.stringify(attempts())
    expect(stored).not.toContain('2001')
    expect(stored).not.toContain('db8')
  })
})

describe('which ways to sign in', () => {
  const ways = (e = env) => invokeAsSession(getWays, e, { path: '/api/auth/ways' })

  it('lists the configured providers, and reads no database', async () => {
    world.clearLog()
    const response = await ways()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ providers: ['google', 'apple'], review: false, test: false })
    expect(world.log).toEqual([])
  })

  it('leaves out a provider with a setting missing, and offers none without the rate key', async () => {
    expect(await (await ways({ ...env, APPLE_PRIVATE_KEY: '' })).json()).toMatchObject({ providers: ['google'] })
    expect(await (await ways(without(env, 'SIGN_IN_RATE_KEY'))).json()).toMatchObject({ providers: [] })
  })

  it('is a 404 that reads nothing on a host that is not a session host', async () => {
    world.clearLog()
    expect((await ways(without(env, 'SESSION_HOSTS'))).status).toBe(404)
    expect((await ways({ ...env, SESSION_HOSTS: 'other.example' })).status).toBe(404)
    expect(world.log).toEqual([])
  })
})

describe('the routes that need no session', () => {
  it('are the sign-in routes and the App Store’s notices alone: none acts on an account', () => {
    expect(PUBLIC_ROUTES.map((route) => `${route.method} ${route.path}`).sort()).toEqual([
      'GET /api/auth/google/callback',
      'GET /api/auth/ios/return',
      'GET /api/auth/ways',
      'POST /api/auth/apple/callback',
      'POST /api/auth/dev',
      'POST /api/auth/redeem',
      'POST /api/auth/review',
      'POST /api/auth/start',
      'POST /api/store/apple/notifications',
    ])
    for (const { path } of PUBLIC_ROUTES) {
      expect(path.startsWith('/api/account')).toBe(false)
      expect(path.startsWith('/api/auth/') || path === '/api/store/apple/notifications', path).toBe(true)
    }
  })

  it('are public for their own method only: any other route or method still needs a session', async () => {
    for (const [method, path] of [
      ['GET', '/api/auth/start'],
      ['POST', '/api/auth/ways'],
      ['POST', '/api/auth/google/callback'],
      ['GET', '/api/auth/apple/callback'],
      ['GET', '/api/auth/redeem'],
      ['POST', '/api/auth/sign-out'],
      ['GET', '/api/expenses/reference'],
    ] as const) {
      world.clearLog()
      const response = await invokeAsSession(getReference, env, {
        method,
        path,
        headers: { 'sec-fetch-site': 'same-origin' },
      })
      expect(response.status, `${method} ${path}`).toBe(401)
      expect(response.headers.get('WWW-Authenticate'), path).toBe('Keel-Session')
      expect(world.log, path).toEqual([])
    }
  })

  it('are compared as the router serves them: every spelling of one is public, and of anything else is not', async () => {
    for (const path of ['/api/auth/Ways', '/API/AUTH/WAYS', '/api/auth/%77ays', '/api/auth/ways/']) {
      world.clearLog()
      const response = await invokeAsSession(getWays, env, { path })
      expect(response.status, path).toBe(200)
      expect(world.log, path).toEqual([])
    }
    for (const path of ['/api/auth/Sign-Out', '/API/AUTH/WAYS/X', '/api/auth/way%73x', '/api/Account/sign-ins']) {
      const response = await invokeAsSession(getWays, env, { path })
      expect(response.status, path).toBe(401)
    }
  })

  it('run for a signed-in person too, without reading the session', async () => {
    const userId = Number(users().at(0)?.id)
    const { token } = await createSession(env.DB, { userId, provider: 'google', surface: 'web' })
    world.clearLog()
    const response = await invokeAsSession(getWays, env, { path: '/api/auth/ways', token })
    expect(response.status).toBe(200)
    expect(world.log).toEqual([])
  })
})

describe('Apple’s exemption from the same-origin JSON rule', () => {
  it('is that one method on that one path: its neighbours, and other methods on it, are refused', async () => {
    for (const [method, path] of [
      ['POST', '/api/auth/google/callback'],
      ['POST', '/api/auth/apple/callbacks'],
      ['POST', '/api/auth/apple'],
      ['POST', '/api/auth/apple/callback/x'],
      ['POST', '/api/auth/start'],
      ['PUT', '/api/auth/apple/callback'],
      ['DELETE', '/api/auth/apple/callback'],
      ['POST', '/api/expenses/transactions'],
    ] as const) {
      world.clearLog()
      const response = await backFromApple({ code: 'x', state: randomToken() }, { method, path })
      expect(response.status, `${method} ${path}`).toBe(403)
      expect(world.log, path).toEqual([])
    }
  })
})

describe('with SESSION_HOSTS unset', () => {
  it('every sign-in route is a 404 that reads nothing and calls no provider', async () => {
    const challenge = await pkceChallenge(randomToken())
    const unset = without(env, 'SESSION_HOSTS')
    world.clearLog()
    const answers = [
      await start('google', { e: unset }),
      await start('google', { e: unset, body: { provider: 'google', challenge, surface: 'computer' } }),
      await backFromGoogle({ code: 'x', state: randomToken() }, unset),
      await backFromApple({ code: 'x', state: randomToken() }, { e: unset }),
      await invokeAsSession(getWays, unset, { path: '/api/auth/ways' }),
    ]
    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404, 404])
    expect(world.log).toEqual([])
    expect(sent).toEqual([])
  })
})
