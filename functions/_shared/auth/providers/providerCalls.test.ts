// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { base64urlDecode } from '#functions/_shared/es256.ts'
import { createIdp, type Idp } from '#functions/_shared/testing/accessIdp.ts'
import { testAppleKey, type TestAppleKey } from '#functions/_shared/testing/appleTesting.ts'
import type { KeyInSet } from '#functions/_shared/jwt/keySetCache.ts'
import { APPLE_KEY_SET_URL, GOOGLE_KEY_SET_URL } from './idTokens'
import {
  APPLE_REVOKE_URL,
  APPLE_TOKEN_URL,
  GOOGLE_TOKEN_URL,
  exchangeAppleCode,
  exchangeGoogleCode,
  revokeAppleToken,
  type ProviderDeps,
} from './providerCalls'
import { PROVIDER_TIMEOUT_MS } from './postForm'

/** A fixed moment, so nothing depends on today's date. */
const NOW_MS = 1_800_000_000_000
const NOW = NOW_MS / 1000
const NONCE = 'nonce-for-this-sign-in'
const EMAIL = 'owner@example.com'
const CODE = ['code', 'from', 'the', 'provider'].join('-')
const VERIFIER = ['pkce', 'verifier', 'for', 'this', 'flow'].join('-')
const REDIRECT = 'https://keel.example/api/auth/callback/test'
// Built at run time: a secret scanner reads a literal token-shaped string as a live secret.
const REFRESH = ['refresh', 'token', 'issued', 'by', 'apple'].join('.')
const GOOGLE_SECRET = ['google', 'client', 'secret', 'for', 'tests'].join('-')

let google: Idp
let apple: Idp
let appleKey: TestAppleKey

beforeAll(async () => {
  google = await createIdp('google-key-1')
  apple = await createIdp('apple-key-1')
  appleKey = await testAppleKey()
})

const googleEnv = () => ({ GOOGLE_CLIENT_ID: 'test-client.apps.example', GOOGLE_CLIENT_SECRET: GOOGLE_SECRET })
const appleEnv = () => ({
  APPLE_SERVICES_ID: 'com.example.keel.web',
  APPLE_TEAM_ID: 'TESTTEAM01',
  APPLE_KEY_ID: 'TESTKEY001',
  APPLE_PRIVATE_KEY: appleKey.pem,
})

interface Sent {
  url: string
  method: string
  contentType: string | null
  form: Record<string, string>
  redirect: RequestInit['redirect']
  signal: AbortSignal | null
}

type Answer = (sent: Sent) => Response | Promise<Response>

let sent: Sent[]
let answer: Answer
let logged: string[]
let lines: unknown[]

const keys: KeyInSet = (
  url,
  kid,
) => {
  if (url === GOOGLE_KEY_SET_URL && kid === google.kid) return Promise.resolve(google.keyPair.publicKey)
  if (url === APPLE_KEY_SET_URL && kid === apple.kid) return Promise.resolve(apple.keyPair.publicKey)
  return Promise.resolve(null)
}

const deps = (): ProviderDeps => ({
  keys,
  now: () => NOW_MS,
  fetch: async (
    input,
    init,
  ) => {
    const request: Sent = {
      url: input instanceof Request ? input.url : input.toString(),
      method: init?.method ?? 'GET',
      contentType: new Headers(init?.headers).get('Content-Type'),
      form: Object.fromEntries(init?.body instanceof URLSearchParams ? init.body : []),
      redirect: init?.redirect,
      signal: init?.signal ?? null,
    }
    sent.push(request)
    return answer(request)
  },
})

beforeEach(() => {
  sent = []
  lines = []
  logged = []
  answer = () => new Response('', { status: 200 })
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      if (method === 'log') lines.push(args[0])
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const json = (
  value: unknown,
  status = 200,
) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

const googleToken = (over: Record<string, unknown> = {}) =>
  google.sign({
    iss: 'https://accounts.google.com',
    aud: 'test-client.apps.example',
    azp: 'test-client.apps.example',
    sub: '100000000000000000001',
    email: EMAIL,
    email_verified: true,
    nonce: NONCE,
    iat: NOW - 5,
    exp: NOW + 3600,
    ...over,
  })

const appleToken = (over: Record<string, unknown> = {}) =>
  apple.sign({
    iss: 'https://appleid.apple.com',
    aud: 'com.example.keel.web',
    sub: '000001.test0000000000000000000000.0001',
    email: EMAIL,
    email_verified: 'true',
    nonce: NONCE,
    nonce_supported: true,
    iat: NOW - 5,
    exp: NOW + 600,
    ...over,
  })

const exchangeGoogle = (env: Record<string, string | undefined> = googleEnv()) =>
  exchangeGoogleCode(env, { code: CODE, redirectUri: REDIRECT, codeVerifier: VERIFIER, nonce: NONCE }, deps())
const exchangeApple = (env: Record<string, string | undefined> = appleEnv()) =>
  exchangeAppleCode(env, { code: CODE, redirectUri: REDIRECT, nonce: NONCE }, deps())
const revokeApple = (env: Record<string, string | undefined> = appleEnv()) => revokeAppleToken(env, REFRESH, deps())

const caught = (running: Promise<unknown>) =>
  running.then(
    () => null,
    (error: { status: number; message: string }) => ({ status: error.status, message: error.message }),
  )

async function secretVerifies(secret: string): Promise<boolean> {
  const [header, claims, signature] = secret.split('.') as [string, string, string]
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    appleKey.publicKey,
    base64urlDecode(signature),
    new TextEncoder().encode(`${header}.${claims}`),
  )
}

describe("exchanging Google's code", () => {
  it("posts the code with the client's secret and the PKCE verifier, and verifies the ID token it gets", async () => {
    answer = async () => json({ access_token: 'ignored', id_token: await googleToken() })

    expect(await exchangeGoogle()).toEqual({
      sub: '100000000000000000001',
      email: EMAIL,
      emailVerified: true,
      hostedDomain: null,
    })
    expect(sent).toEqual([
      {
        url: GOOGLE_TOKEN_URL,
        method: 'POST',
        contentType: 'application/x-www-form-urlencoded',
        form: {
          grant_type: 'authorization_code',
          code: CODE,
          client_id: 'test-client.apps.example',
          client_secret: GOOGLE_SECRET,
          redirect_uri: REDIRECT,
          code_verifier: VERIFIER,
        },
        redirect: 'manual',
        signal: expect.any(AbortSignal) as unknown,
      },
    ])
    expect(lines).toEqual([
      { event: 'sign-in-provider', provider: 'google', call: 'token', outcome: 'ok', status: 200, ms: 0 },
    ])
  })

  it('refuses the ID token in the answer when it fails a check, here a nonce from another sign-in', async () => {
    answer = async () => json({ id_token: await googleToken({ nonce: 'another-sign-in' }) })

    expect(await caught(exchangeGoogle())).toEqual({ status: 401, message: 'Not authenticated' })
  })
})

describe("exchanging Apple's code", () => {
  it('posts the code with a fresh client secret, verifies the ID token and keeps the refresh token', async () => {
    answer = async () => json({ id_token: await appleToken(), refresh_token: REFRESH, access_token: 'ignored' })

    expect(await exchangeApple()).toEqual({
      identity: {
        sub: '000001.test0000000000000000000000.0001',
        email: EMAIL,
        emailVerified: true,
        isPrivateEmail: false,
        transferSub: null,
      },
      refreshToken: REFRESH,
    })
    const [request] = sent as [Sent]
    expect(request).toMatchObject({
      url: APPLE_TOKEN_URL,
      method: 'POST',
      contentType: 'application/x-www-form-urlencoded',
      redirect: 'manual',
    })
    expect(Object.keys(request.form).sort()).toEqual([
      'client_id',
      'client_secret',
      'code',
      'grant_type',
      'redirect_uri',
    ])
    expect(request.form).toMatchObject({
      client_id: 'com.example.keel.web',
      code: CODE,
      grant_type: 'authorization_code',
      redirect_uri: REDIRECT,
    })
    expect(await secretVerifies(request.form.client_secret as string)).toBe(true)
  })

  it('answers no refresh token when Apple sends none', async () => {
    answer = async () => json({ id_token: await appleToken() })

    expect(await exchangeApple()).toMatchObject({ refreshToken: null })
  })

  it('refuses the ID token in the answer when it fails a check, here no nonce support', async () => {
    answer = async () => json({ id_token: await appleToken({ nonce_supported: false }) })

    expect(await caught(exchangeApple())).toEqual({ status: 401, message: 'Not authenticated' })
  })
})

describe("revoking Apple's token", () => {
  it('posts the refresh token with a fresh client secret', async () => {
    await revokeApple()

    const [request] = sent as [Sent]
    expect(request).toMatchObject({
      url: APPLE_REVOKE_URL,
      method: 'POST',
      contentType: 'application/x-www-form-urlencoded',
      redirect: 'manual',
      form: {
        client_id: 'com.example.keel.web',
        token: REFRESH,
        token_type_hint: 'refresh_token',
      },
    })
    expect(await secretVerifies(request.form.client_secret as string)).toBe(true)
    expect(lines).toEqual([
      { event: 'sign-in-provider', provider: 'apple', call: 'revoke', outcome: 'ok', status: 200, ms: 0 },
    ])
  })
})

/**
 * Resolves once the request has reached the provider. Making Apple's client secret is real asynchronous work that fake
 * timers do not drive, so the clock is only moved once the call is on its way and its cut-off is set.
 */
function sentToProvider() {
  let arrived = () => undefined as void
  const reached = new Promise<void>((resolve) => {
    arrived = resolve
  })
  return { reached, arrived: () => arrived() }
}

const calls = [
  { name: "Google's code", provider: 'google', call: 'token', run: () => exchangeGoogle() },
  { name: "Apple's code", provider: 'apple', call: 'token', run: () => exchangeApple() },
  { name: "Apple's revoke", provider: 'apple', call: 'revoke', run: () => revokeApple() },
] as const

describe.each(calls)('$name, when the provider', ({ provider, call, run }) => {
  it('refuses the request: 401 for a code (used or expired), 502 for a revoke, logged as rejected', async () => {
    answer = () => json({ error: 'invalid_grant' }, 400)

    expect(await caught(run())).toMatchObject({ status: call === 'token' ? 401 : 502 })
    expect(lines).toEqual([{ event: 'sign-in-provider', provider, call, outcome: 'rejected', status: 400, ms: 0 }])
  })

  it('redirects elsewhere: refused without being followed, and the log says neither where nor what was sent', async () => {
    const elsewhere = 'https://elsewhere.example/collect'
    answer = () => new Response(null, { status: 302, headers: { Location: elsewhere } })

    const result = await caught(run())

    expect(result).toMatchObject({ status: call === 'token' ? 401 : 502 })
    expect(sent).toHaveLength(1)
    expect(lines).toEqual([{ event: 'sign-in-provider', provider, call, outcome: 'rejected', status: 302, ms: 0 }])
    const said = `${result?.message ?? ''} ${logged.join(' ')}`
    for (const secret of [elsewhere, CODE, REFRESH, GOOGLE_SECRET]) expect(said).not.toContain(secret)
  })

  it('fails on its side: 503', async () => {
    answer = () => new Response('down', { status: 502 })

    expect(await caught(run())).toMatchObject({ status: 503 })
    expect(lines).toEqual([{ event: 'sign-in-provider', provider, call, outcome: 'unavailable', status: 502, ms: 0 }])
  })

  it('cannot be reached: 503', async () => {
    answer = () => Promise.reject(new TypeError(`network error for ${CODE}`))

    expect(await caught(run())).toMatchObject({ status: 503 })
    expect(lines).toEqual([{ event: 'sign-in-provider', provider, call, outcome: 'unavailable', status: 0, ms: 0 }])
  })

  it('is cut off at five seconds without an answer, and not before', async () => {
    vi.useFakeTimers()
    const called = sentToProvider()
    answer = (request) => {
      called.arrived()
      return new Promise((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    }
    let settled: unknown = 'pending'
    const running = caught(run()).then((result) => {
      settled = result
    })

    await called.reached
    await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS - 1)
    expect(settled).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    await running
    expect(PROVIDER_TIMEOUT_MS).toBe(5_000)
    expect(settled).toMatchObject({ status: 503 })
    expect(lines).toEqual([{ event: 'sign-in-provider', provider, call, outcome: 'timeout', status: 0, ms: 0 }])
  })

  it('sends its headers and then never finishes the body: cut off at five seconds too', async () => {
    vi.useFakeTimers()
    const called = sentToProvider()
    answer = (request) => {
      called.arrived()
      return new Response(
        new ReadableStream({
          start(controller) {
            request.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
          },
        }),
        { status: 200 },
      )
    }
    const running = caught(run())

    await called.reached
    await vi.advanceTimersByTimeAsync(PROVIDER_TIMEOUT_MS)
    expect(await running).toMatchObject({ status: 503 })
    expect(lines).toEqual([{ event: 'sign-in-provider', provider, call, outcome: 'timeout', status: 200, ms: 0 }])
  })
})

describe.each(calls.filter((c) => c.call === 'token'))('$name, when the answer', ({ provider, run }) => {
  it.each([
    ['is not JSON', () => new Response('<html>', { status: 200 })],
    ['carries no ID token', () => json({ access_token: 'only' })],
    ['carries an ID token that is not text', () => json({ id_token: 7 })],
  ])('%s: 503, logged as malformed', async (_case, make) => {
    answer = make

    expect(await caught(run())).toMatchObject({ status: 503 })
    expect(lines).toEqual([
      { event: 'sign-in-provider', provider, call: 'token', outcome: 'malformed', status: 200, ms: 0 },
    ])
  })
})

describe('a provider that is not configured', () => {
  it.each([
    ['GOOGLE_CLIENT_ID', () => exchangeGoogle({ ...googleEnv(), GOOGLE_CLIENT_ID: undefined })],
    ['GOOGLE_CLIENT_SECRET', () => exchangeGoogle({ ...googleEnv(), GOOGLE_CLIENT_SECRET: '' })],
    ['APPLE_SERVICES_ID', () => exchangeApple({ ...appleEnv(), APPLE_SERVICES_ID: undefined })],
    ['APPLE_TEAM_ID', () => exchangeApple({ ...appleEnv(), APPLE_TEAM_ID: undefined })],
    ['APPLE_KEY_ID', () => revokeApple({ ...appleEnv(), APPLE_KEY_ID: undefined })],
    ['APPLE_PRIVATE_KEY', () => revokeApple({ ...appleEnv(), APPLE_PRIVATE_KEY: undefined })],
    ['APPLE_PRIVATE_KEY', () => exchangeApple({ ...appleEnv(), APPLE_PRIVATE_KEY: 'not a key' })],
  ])('without a usable %s answers 503 naming it, and calls nobody', async (name, run) => {
    const result = await caught(run())

    expect(result).toMatchObject({ status: 503 })
    expect(result?.message).toContain(name)
    expect(sent).toEqual([])
  })
})

describe('the log of every call', () => {
  it('never holds a code, verifier, secret, key, token, email or nonce', async () => {
    const idTokens = [await googleToken(), await appleToken(), await googleToken({ nonce: 'x' })]
    const runs: Array<[Answer, () => Promise<unknown>]> = [
      [() => json({ id_token: idTokens[0] }), () => exchangeGoogle()],
      [() => json({ id_token: idTokens[1], refresh_token: REFRESH }), () => exchangeApple()],
      [() => json({ id_token: idTokens[2] }), () => exchangeGoogle()],
      [() => json({ error: 'invalid_grant', error_description: CODE }, 400), () => exchangeApple()],
      [() => new Response(`down ${REFRESH}`, { status: 500 }), () => revokeApple()],
      [() => Promise.reject(new TypeError(`failed ${CODE}`)), () => exchangeGoogle()],
      [() => json({}), () => revokeApple({ ...appleEnv(), APPLE_PRIVATE_KEY: appleKey.body.slice(0, 40) })],
      [() => json({}), () => exchangeGoogle({ GOOGLE_CLIENT_ID: 'test-client.apps.example' })],
    ]
    const secrets: string[] = []
    for (const [make, run] of runs) {
      answer = (request) => {
        if (request.form.client_secret?.includes('.')) secrets.push(...request.form.client_secret.split('.'))
        return make(request)
      }
      await caught(run())
    }
    const log = logged.join('\n')

    expect(log).toContain('sign-in-provider')
    const forbidden = [
      CODE,
      VERIFIER,
      REFRESH,
      GOOGLE_SECRET,
      EMAIL,
      NONCE,
      appleKey.body.slice(0, 40),
      ...idTokens.flatMap((token) => token.split('.')),
      ...secrets,
    ]
    for (const secret of forbidden) expect(log).not.toContain(secret)
  })
})
