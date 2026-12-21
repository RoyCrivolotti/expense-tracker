// @vitest-environment node
/**
 * The stand-in site the browser checks sign in against (`scripts/offlineStart/signIn.mjs`), asked over HTTP what the
 * real routes are asked in process, and compared whole: status, every header, cookies and body. A page test against a
 * stand-in that answered differently would prove nothing about the app.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '#functions/_shared/env.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { providerKeys } from '#functions/_shared/auth/providers/idTokens.ts'
import { pkceChallenge, randomToken } from '#functions/_shared/auth/signInFlows.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { createStandInApple } from '#functions/_shared/testing/standInApple.ts'
import {
  STAND_IN_GOOGLE_CLIENT,
  STAND_IN_GOOGLE_SECRET,
  createStandInGoogle,
} from '#functions/_shared/testing/standInGoogle.ts'
import { ASSOCIATION_FILE, STAND_IN_IOS_APP, startSignIn } from '#scripts/offlineStart/signIn.mjs'
import { startSite } from '#scripts/offlineStart/site.mjs'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequest as associationFile } from '#functions/.well-known/apple-app-site-association.ts'
import { onRequestGet as getStatus } from '../access/status'
import { onRequestPost as postConfirmFinish } from '../account/sign-ins/finish'
import { onRequestPost as postConfirmStart } from '../account/sign-ins/start'
import { onRequestPost as appleCallback } from './apple/callback'
import { onRequestPost as postDev } from './dev'
import { onRequestGet as googleCallback } from './google/callback'
import { onRequestGet as getIosReturn } from './ios/return'
import { onRequestPost as postRedeem } from './redeem'
import { onRequestPost as postSignOut } from './sign-out'
import { onRequestPost as postEverywhere } from './sign-out-everywhere'
import { onRequestPost as postStart } from './start'
import { onRequestGet as getWays } from './ways'
import { onRequestPost as postWelcome } from './welcome'

const PERSON = { sub: 'stand-in-person-1', email: 'test.person@example.com' }

interface Ask {
  method?: 'GET' | 'POST'
  path: string
  body?: unknown
  /** A form, as Apple posts one. */
  form?: Record<string, string>
  cookie?: string
  headers?: Record<string, string>
}

/** One of the two servers: how to ask it, and what the person does on the provider's page. */
interface Server {
  ask(ask: Ask): Promise<Response>
  /** Where the provider's page sends the person back to when they agree, as the fields it sends. */
  agree(authorizeUrl: string): Promise<Record<string, string>>
  /** Lets everyone's free month run out, as a month passing would. */
  endFreeMonths(): void
}

const LONG_AGO = "UPDATE users SET free_month_began_at = '2000-01-01T00:00:00.000Z'"

type Handler = Parameters<typeof invokeExpenseApiRoute>[0]['handler']
const HANDLERS: Record<string, Handler> = {
  'GET /api/access/status': getStatus,
  'GET /api/auth/ways': getWays,
  'POST /api/auth/start': postStart,
  'GET /api/auth/google/callback': googleCallback,
  'POST /api/auth/apple/callback': appleCallback,
  'GET /api/auth/ios/return': getIosReturn,
  'POST /api/auth/redeem': postRedeem,
  'POST /api/auth/dev': postDev,
  'POST /api/account/sign-ins/start': postConfirmStart,
  'POST /api/account/sign-ins/finish': postConfirmFinish,
  'POST /api/auth/sign-out': postSignOut,
  'POST /api/auth/sign-out-everywhere': postEverywhere,
  'POST /api/auth/welcome': postWelcome,
}
/** What stands behind a route this test does not know: it answers only a request the middleware let through. */
const behind: Handler = () =>
  new Response(JSON.stringify({ behind: true }), { headers: { 'content-type': 'application/json' } })

function bodyOf(ask: Ask): { rawBody?: string; headers: Record<string, string> } {
  const headers = { 'sec-fetch-site': 'same-origin', ...(ask.cookie ? { cookie: ask.cookie } : {}) }
  if (ask.form) {
    return {
      rawBody: new URLSearchParams(ask.form).toString(),
      headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded', ...ask.headers },
    }
  }
  if (ask.body === undefined) return { headers: { ...headers, ...ask.headers } }
  return {
    rawBody: JSON.stringify(ask.body),
    headers: { ...headers, 'content-type': 'application/json', ...ask.headers },
  }
}

/** The real routes, in process, with providers of their own. */
async function realServer(settings: Partial<Env>): Promise<Server> {
  const google = await createStandInGoogle(() => new Date())
  const apple = await createStandInApple(() => new Date())
  providerKeys.clear()
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    (input.includes('apple.com') ? apple : google).fetch(input, init),
  )
  const db = migratedDatabase()
  const env: Env = {
    DB: sqliteD1(db, newStats()),
    SESSION_HOSTS: 'localhost,127.0.0.1',
    GOOGLE_CLIENT_ID: STAND_IN_GOOGLE_CLIENT,
    GOOGLE_CLIENT_SECRET: STAND_IN_GOOGLE_SECRET,
    ...apple.settings,
    SIGN_IN_RATE_KEY: crypto.randomUUID(),
    FREE_MONTH_NOTE_KEY: `${crypto.randomUUID()}${crypto.randomUUID()}`,
    IOS_APP_IDS: STAND_IN_IOS_APP,
    ...settings,
  }
  return {
    async ask(ask) {
      const method = ask.method ?? 'GET'
      const { rawBody, headers } = bodyOf(ask)
      if (ask.path === ASSOCIATION_FILE) {
        const request = new Request(`http://127.0.0.1:8790${ask.path}`, { method, headers })
        return associationFile({ request, env } as unknown as Parameters<typeof associationFile>[0])
      }
      return invokeExpenseApiRoute({
        handler: HANDLERS[`${method} ${ask.path.split('?', 1)[0] as string}`] ?? behind,
        repo: createD1ExpenseRepository(env),
        env,
        url: `http://127.0.0.1:8790${ask.path}`,
        method,
        email: false,
        host: 'as-given',
        extraHeaders: headers,
        ...(rawBody === undefined ? {} : { rawBody }),
      })
    },
    agree(authorizeUrl) {
      const url = new URL(authorizeUrl)
      const provider = url.hostname === 'appleid.apple.com' ? apple : google
      return Promise.resolve({ code: provider.consent(url, PERSON), state: url.searchParams.get('state') ?? '' })
    },
    endFreeMonths: () => db.exec(LONG_AGO),
  }
}

/** The fields the stand-in's page sends back for a choice, read out of its HTML. */
async function choiceOn(
  authorizeUrl: string,
  id: 'agree' | 'cancel',
): Promise<Record<string, string>> {
  const html = (await (await fetch(authorizeUrl)).text()).replaceAll('&#38;', '&')
  const link = new RegExp(`<a id="${id}" href="([^"]+)"`).exec(html)?.[1]
  if (link !== undefined) return Object.fromEntries(new URL(link).searchParams)
  const form = html.split('<form').find((part) => part.includes(`id="${id}"`)) ?? ''
  return Object.fromEntries(
    [...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]] as const),
  ) as Record<string, string>
}

let dist: string
beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'stand-in-site-'))
  writeFileSync(join(dist, 'index.html'), '<title>Keel</title>')
})
afterAll(() => rmSync(dist, { recursive: true, force: true }))

let signIn: Awaited<ReturnType<typeof startSignIn>>
let site: Awaited<ReturnType<typeof startSite>>
let open = false
async function standIn(env: Partial<Env> = {}): Promise<Server> {
  signIn = await startSignIn({ env })
  site = await startSite({ root: dist, signIn })
  site.state.api.set('/api/expenses/reference', { behind: true })
  open = true
  return {
    ask(ask) {
      const { rawBody, headers } = bodyOf(ask)
      return fetch(`${site.origin}${ask.path}`, {
        method: ask.method ?? 'GET',
        headers,
        redirect: 'manual',
        ...(rawBody === undefined ? {} : { body: rawBody }),
      })
    },
    agree: (authorizeUrl) => choiceOn(authorizeUrl, 'agree'),
    endFreeMonths: () => (signIn.db as DatabaseSync).exec(LONG_AGO),
  }
}

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (open) {
    await site.close()
    await signIn.close()
    open = false
  }
})

// ---- what is compared ----

/** Written by the HTTP connection, not by the server's code. */
const CONNECTION = new Set(['date', 'connection', 'keep-alive', 'transfer-encoding', 'content-length'])

/** What differs by its nature between two servers: random codes, times, and the port. */
function masked(text: string): string {
  return text
    .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g, '<mark>')
    .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '<code>')
    .replace(/("id":")[A-Za-z0-9_-]{22}"/g, '$1<handle>"')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<time>')
    .replace(/https?(:\/\/|%3A%2F%2F)127\.0\.0\.1(:|%3A)\d+/g, '<site>')
}

interface Answer {
  status: number
  headers: Array<[string, string]>
  body: string
}

async function read(response: Response): Promise<Answer> {
  return {
    status: response.status,
    headers: [...response.headers]
      .filter(([name]) => !CONNECTION.has(name))
      .map(([name, value]): [string, string] => [name, masked(value)])
      .sort((a, b) => a.join().localeCompare(b.join())),
    body: masked(await response.text()),
  }
}

const header = (
  answer: Answer | undefined,
  name: string,
) => answer?.headers.filter(([n]) => n === name).map(([, value]) => value)

/** The session cookie of an answer, as a browser sends it back. */
const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';', 1)[0] as string)
    .find((cookie) => cookie.startsWith('keel_session=')) ?? ''

/** Every question, in order, with what each answered. */
async function transcript(server: Server): Promise<Record<string, Answer>> {
  const said: Record<string, Answer> = {}
  const ask = async (
    what: string,
    question: Ask,
  ): Promise<Response> => {
    const response = await server.ask(question)
    said[what] = await read(response.clone())
    return response
  }
  const post = (
    what: string,
    path: string,
    rest: Omit<Ask, 'path' | 'method'> = {},
  ) => ask(what, { method: 'POST', path, ...rest })
  /** From the press of a button to the hand-over in the address; with `from`, a trip started by someone signed in. */
  const trip = async (
    provider: 'google' | 'apple',
    from?: { purpose: 'prove' | 'link'; cookie: string },
    surface: 'web' | 'ios' = 'web',
  ): Promise<{ handover: string; verifier: string }> => {
    const verifier = randomToken()
    const what = `${from ? `${from.purpose}, ` : ''}${provider}${surface === 'ios' ? ', in the iPhone app' : ''}`
    const body = { provider, challenge: await pkceChallenge(verifier), surface }
    const started = from
      ? await post(`start ${what}`, '/api/account/sign-ins/start', {
          body: { ...body, purpose: from.purpose },
          cookie: from.cookie,
        })
      : await post(`start ${what}`, '/api/auth/start', { body })
    const { authorizeUrl } = await started.json<{ authorizeUrl: string }>()
    // The address of the provider's page is the one thing that is the stand-in's own; its query is not.
    said[`start ${what}`] = { ...(said[`start ${what}`] as Answer), body: masked(new URL(authorizeUrl).search) }
    const fields = await server.agree(authorizeUrl)
    const back =
      provider === 'google'
        ? await ask(`back from ${what}`, {
            path: `/api/auth/google/callback?${new URLSearchParams(fields).toString()}`,
          })
        : await post(`back from ${what}`, '/api/auth/apple/callback', {
            form: fields,
            headers: { 'sec-fetch-site': 'cross-site' },
          })
    const handover = (back.headers.get('location') ?? '').replace(/^(\/#signed-in|keel-dev:\/signed-in\?h)=/, '')
    return { handover, verifier }
  }
  const signedIn = async (provider: 'google' | 'apple'): Promise<string> =>
    cookieOf(await post(`redeem ${provider}`, '/api/auth/redeem', { body: await trip(provider) }))

  await ask('status, nobody', { path: '/api/access/status' })
  await ask('status, a made-up session', { path: '/api/access/status', cookie: `keel_session=${randomToken()}` })
  await ask('status, not a session’s shape', { path: '/api/access/status', cookie: 'keel_session=short' })
  await ask('data, nobody', { path: '/api/expenses/reference' })
  await ask('ways', { path: '/api/auth/ways' })
  await post('the test sign-in', '/api/auth/dev', { body: { email: 'someone@example.com' } })

  const challenge = await pkceChallenge(randomToken())
  await post('start, an unknown provider', '/api/auth/start', { body: { provider: 'x', challenge, surface: 'web' } })
  await post('start, an extra field', '/api/auth/start', {
    body: { provider: 'google', challenge, surface: 'web', mode: 'link' },
  })
  for (const provider of ['google', 'apple'] as const) {
    const trodden = await trip(provider, undefined, 'ios')
    await post(`redeem ${provider}, in the iPhone app`, '/api/auth/redeem', { body: trodden })
  }
  await ask('the iPhone return', { path: `/api/auth/ios/return?h=${randomToken()}` })
  await ask('the association file', { path: ASSOCIATION_FILE })
  await post('start, as a form', '/api/auth/start', { form: { provider: 'google' } })
  await post('start, from another site', '/api/auth/start', { body: {}, headers: { 'sec-fetch-site': 'cross-site' } })
  await ask('back with a made-up state', { path: `/api/auth/google/callback?code=x&state=${randomToken()}` })

  const stolen = await trip('google')
  await post('redeem, a wrong verifier', '/api/auth/redeem', { body: { ...stolen, verifier: randomToken() } })
  await post('redeem, the right one after it', '/api/auth/redeem', { body: stolen })
  await post('redeem, a made-up code', '/api/auth/redeem', { body: { ...stolen, handover: randomToken() } })
  await post('redeem, no verifier', '/api/auth/redeem', { body: { handover: stolen.handover } })

  const cookie = await signedIn('google')
  const other = await signedIn('google')
  await ask('status, no ledger yet', { path: '/api/access/status', cookie })
  await ask('data, no ledger yet', { path: '/api/expenses/reference', cookie })
  await post('start a ledger, nobody', '/api/auth/welcome', { body: {} })
  await post('start a ledger', '/api/auth/welcome', { body: {}, cookie })
  await post('start a ledger, again', '/api/auth/welcome', { cookie: other })
  await ask('status, signed in', { path: '/api/access/status', cookie })
  await ask('data, signed in', { path: '/api/expenses/reference', cookie })
  server.endFreeMonths()
  await post('a write, not entitled', '/api/expenses/transactions', { body: {}, cookie })
  await ask('admin, signed in', { path: '/api/access/admin/users', cookie })
  const FINISH = '/api/account/sign-ins/finish'
  const confirming = { provider: 'google', purpose: 'prove', challenge, surface: 'web' }
  await post('confirm, nobody', '/api/account/sign-ins/start', { body: confirming })
  await post('confirm, not the first sign-in', '/api/account/sign-ins/start', {
    body: { ...confirming, provider: 'apple' },
    cookie,
  })
  await post('add a sign-in, no proof', '/api/account/sign-ins/start', {
    body: { ...confirming, purpose: 'link' },
    cookie,
  })
  const confirmed = await trip('google', { purpose: 'prove', cookie })
  await post('finish, nobody', FINISH, { body: confirmed })
  await post('finish', FINISH, { body: confirmed, cookie })
  await post('finish, again', FINISH, { body: confirmed, cookie })
  await post('finish, a link', FINISH, { body: await trip('apple', { purpose: 'link', cookie }), cookie })

  await post('sign out, nobody', '/api/auth/sign-out')
  await post('sign out', '/api/auth/sign-out', { cookie })
  await ask('status, after signing out', { path: '/api/access/status', cookie })
  await post('sign out everywhere', '/api/auth/sign-out-everywhere', { cookie: other })
  await ask('status, after everywhere', { path: '/api/access/status', cookie: other })

  await ask('status, signed in with apple', { path: '/api/access/status', cookie: await signedIn('apple') })

  const started = await post('start, one more', '/api/auth/start', {
    body: { provider: 'google', challenge, surface: 'web' },
  })
  const state = new URL((await started.json<{ authorizeUrl: string }>()).authorizeUrl).searchParams.get('state') ?? ''
  delete said['start, one more']
  await ask('back, cancelled', { path: `/api/auth/google/callback?error=access_denied&state=${state}` })
  return said
}

describe('the stand-in site', () => {
  it.each([
    ['as the browser checks start it', {}],
    ['with the test sign-in on', { AUTH_DEV_SIGN_IN: '1' }],
    ['with no provider configured', { GOOGLE_CLIENT_ID: '', APPLE_KEY_ID: '', IOS_APP_IDS: '' }],
  ])('answers every question as the real routes do, %s', async (_, settings: Partial<Env>) => {
    const real = await transcriptOrRefusals(await realServer(settings))
    vi.unstubAllGlobals()
    const stood = await transcriptOrRefusals(await standIn(settings))

    expect(Object.keys(stood).length).toBeGreaterThan(8)
    expect(stood).toEqual(real)
  })

  it('answers what the page relies on, so the comparison is not of two wrong servers', async () => {
    const said = await transcript(await standIn())

    expect(said['status, nobody']).toMatchObject({ status: 401 })
    expect(header(said['status, nobody'], 'www-authenticate')).toEqual(['Keel-Session'])
    expect(header(said['status, after signing out'], 'www-authenticate')).toEqual(['Keel-Session-Ended'])
    expect(header(said['status, after everywhere'], 'www-authenticate')).toEqual(['Keel-Session-Ended'])
    expect(said['ways']?.body).toBe('{"providers":["google","apple"],"review":false,"test":false}')
    expect(said['the test sign-in']?.status).toBe(404)
    expect(header(said['back from google'], 'location')).toEqual(['/#signed-in=<code>'])
    expect(header(said['back from apple'], 'location')).toEqual(['/#signed-in=<code>'])
    expect(header(said['back, cancelled'], 'location')).toEqual(['/#sign-in-error=cancelled'])
    for (const provider of ['google', 'apple']) {
      const what = `${provider}, in the iPhone app`
      expect(header(said[`back from ${what}`], 'location')).toEqual(['keel-dev:/signed-in?h=<code>'])
      expect(said[`redeem ${what}`]?.status).toBe(200)
    }
    expect(said['the iPhone return']).toMatchObject({ status: 200 })
    expect(said['the iPhone return']?.body).toContain('Go back to the Keel app.')
    expect(JSON.parse(said['the association file']?.body ?? '')).toMatchObject({
      webcredentials: { apps: [STAND_IN_IOS_APP] },
    })
    expect(header(said['redeem google'], 'set-cookie')).toEqual([
      'keel_seen=<mark>; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000',
      'keel_session=<code>; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000',
    ])
    expect(header(said['sign out'], 'set-cookie')).toEqual(['keel_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'])
    expect(said['a write, not entitled']).toMatchObject({ status: 402 })
    expect(said['data, nobody']?.status).toBe(401)
    expect(said['confirm, nobody']?.status).toBe(401)
    expect(said['confirm, not the first sign-in']?.body).toContain('"code":"not_first_sign_in"')
    expect(said['add a sign-in, no proof']?.body).toContain('"code":"proof_required"')
    expect(header(said['back from prove, google'], 'location')).toEqual(['/#signed-in=<code>'])
    expect(said['finish']).toMatchObject({ status: 200, body: '{"ok":true}' })
    expect(said['finish, again']?.body).toContain('"code":"start_again"')
    expect(said['finish, a link']).toMatchObject({ status: 501 })
    expect(said['status, no ledger yet']?.body).toContain('"isNew":true')
    expect(said['data, no ledger yet']).toMatchObject({ status: 409 })
    expect(said['start a ledger, nobody']?.status).toBe(401)
    expect(said['start a ledger']).toMatchObject({ status: 200, body: '{"ok":true}' })
    expect(said['start a ledger, again']).toMatchObject({ status: 200, body: '{"ok":true}' })
    expect(said['status, signed in']?.body).toContain('"isNew":false')
    expect(said['data, signed in']).toMatchObject({ status: 200, body: '{"behind":true}' })
  })

  it('refuses a wrong verifier, and the hand-over is spent by it', async () => {
    const said = await transcript(await standIn())

    for (const what of ['redeem, a wrong verifier', 'redeem, the right one after it']) {
      expect(said[what]?.status, what).toBe(401)
      expect(header(said[what], 'set-cookie'), what).toEqual([])
    }
  })
})

/** The same questions when no trip can start: those that need none. */
async function transcriptOrRefusals(server: Server): Promise<Record<string, Answer>> {
  const said: Record<string, Answer> = {}
  const probe = await server.ask({ path: '/api/auth/ways' })
  const { providers } = await probe.json<{ providers: string[] }>()
  if (providers.length > 0) return transcript(server)
  const challenge = await pkceChallenge(randomToken())
  const asks: Record<string, Ask> = {
    ways: { path: '/api/auth/ways' },
    status: { path: '/api/access/status' },
    dev: { method: 'POST', path: '/api/auth/dev', body: { email: PERSON.email } },
    redeem: { method: 'POST', path: '/api/auth/redeem', body: { handover: randomToken(), verifier: randomToken() } },
    out: { method: 'POST', path: '/api/auth/sign-out' },
    everywhere: { method: 'POST', path: '/api/auth/sign-out-everywhere' },
    form: { method: 'POST', path: '/api/auth/apple/callback', form: { code: 'x' } },
    google: { method: 'POST', path: '/api/auth/start', body: { provider: 'google', challenge, surface: 'web' } },
    apple: { method: 'POST', path: '/api/auth/start', body: { provider: 'apple', challenge, surface: 'web' } },
    return: { path: '/api/auth/ios/return' },
    association: { path: ASSOCIATION_FILE },
  }
  for (const [what, ask] of Object.entries(asks)) said[what] = await read(await server.ask(ask))
  return said
}

describe('what a page test does with the stand-in', () => {
  const status = (
    server: Server,
    cookie: string,
  ) => server.ask({ path: '/api/access/status', cookie })

  it('signs someone in with no trip, ends every session on purpose, and lets them run out', async () => {
    const server = await standIn()
    const session = async () => {
      const { name, value } = await signIn.sessionFor()
      return `${name}=${value}`
    }
    const first = await session()
    expect(await (await status(server, first)).json()).toMatchObject({ via: 'session', email: PERSON.email })

    await signIn.endSessions()
    expect((await status(server, first)).headers.get('www-authenticate')).toBe('Keel-Session-Ended')

    const second = await session()
    expect((await status(server, second)).status).toBe(200)
    signIn.loseSessions()
    expect((await status(server, second)).headers.get('www-authenticate')).toBe('Keel-Session')
  })

  it('lets people write, or not, those who sign in later included', async () => {
    const server = await standIn()
    signIn.setFree(true)
    signIn.setStarted(true)
    const { name, value } = await signIn.sessionFor()
    const write = () =>
      server.ask({ method: 'POST', path: '/api/expenses/reference', body: {}, cookie: `${name}=${value}` })

    expect((await write()).status).toBe(200)
    signIn.setFree(false)
    expect((await write()).status).toBe(402)
  })

  it('answers a refusal from a route with all it carries: its Retry-After, after ten starts in a minute', async () => {
    const server = await standIn()
    const start = async () =>
      server.ask({
        method: 'POST',
        path: '/api/auth/start',
        body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
      })
    let last = await start()
    // A minute may turn over part way, so more than the ten one minute allows.
    for (let i = 0; i < 20 && last.status === 200; i += 1) last = await start()

    expect(last.status).toBe(429)
    expect(last.headers.get('retry-after')).toMatch(/^\d+$/)
  })

  it('shows a provider’s page that can be cancelled, by a person with a name that is not HTML', async () => {
    const server = await standIn()
    signIn.person = { sub: 'stand-in-person-2', email: '"><b>@example.com' }
    for (const provider of ['google', 'apple']) {
      const started = await server.ask({
        method: 'POST',
        path: '/api/auth/start',
        body: { provider, challenge: await pkceChallenge(randomToken()), surface: 'web' },
      })
      const { authorizeUrl } = await started.json<{ authorizeUrl: string }>()
      expect(await (await fetch(authorizeUrl)).text()).not.toContain('<b>')

      const fields = await choiceOn(authorizeUrl, 'cancel')
      const back = await server.ask(
        provider === 'google'
          ? { path: `/api/auth/google/callback?${new URLSearchParams(fields).toString()}` }
          : { method: 'POST', path: '/api/auth/apple/callback', form: fields },
      )
      expect(back.headers.get('location')).toBe('/#sign-in-error=cancelled')
    }
  })

  it('sends nobody from the provider’s page to anywhere but the site', async () => {
    const server = await standIn()
    const started = await server.ask({
      method: 'POST',
      path: '/api/auth/start',
      body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
    })
    const url = new URL((await started.json<{ authorizeUrl: string }>()).authorizeUrl)
    url.searchParams.set('redirect_uri', 'https://evil.test/api/auth/google/callback')

    expect((await fetch(url)).status).toBe(400)
  })

  it('serves the app’s own files and leaves the site without sign-in as it was', async () => {
    await standIn()
    expect(await (await fetch(`${site.origin}/transactions`)).text()).toBe('<title>Keel</title>')

    const plain = await startSite({ root: dist })
    try {
      plain.state.api.set('/api/access/status', { status: 'allowed' })
      expect(await (await fetch(`${plain.origin}/api/access/status`)).json()).toEqual({ status: 'allowed' })
      expect((await fetch(`${plain.origin}/api/auth/ways`)).status).toBe(404)
    } finally {
      await plain.close()
    }
  })
})
