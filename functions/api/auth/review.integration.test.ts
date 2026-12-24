// @vitest-environment node
/**
 * Apple's reviewer's sign-in, through the real middleware over the real migrations. The breaking cases come first: where
 * it does not exist, what a wrong try answers and writes, how fast tries are refused, and that clearing the code ends
 * the reviewer's sessions. Then what the right code opens, and that deleting it needs no proof for the reviewer alone.
 */
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findOrCreateUser } from '#functions/_shared/auth/findUser.ts'
import { reviewSessionProvider } from '#functions/_shared/auth/reviewSignIn.ts'
import { createSession } from '#functions/_shared/auth/sessions.ts'
import type { Env } from '#functions/_shared/env.ts'
import { demoDataset } from '#functions/_shared/review/demoLedger.ts'
import { createExpenseWorld } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import type { Handler } from '#functions/_shared/testing/expenseWorld.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getStatus } from '../access/status'
import { onRequestDelete as deleteAccount } from '../account/index'
import { onRequestPost as postCategory } from '../expenses/categories/index'
import { onRequestPost as postReview } from './review'
import { onRequestGet as getWays } from './ways'

const NOW = new Date('2027-03-10T12:00:00.000Z')
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
const CODE = ['review', 'code', 'for', 'the', 'tests', 'only'].join('-')
const RATE_KEY = ['rate', 'key', 'for', 'tests'].join('-')
const ADDRESS = '203.0.113.7'

let sqlite: DatabaseSync
let env: Env
let logged: string[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  const world = createExpenseWorld(sqlite, sqliteD1(sqlite))
  env = {
    ...withSessionHost(world.env),
    REVIEW_SIGN_IN_CODE: CODE,
    SIGN_IN_RATE_KEY: RATE_KEY,
  }
  logged = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})

afterEach(() => {
  // Whatever a test did, the code never reached a log.
  expect(logged.join('\n')).not.toContain(CODE)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const rows = (
  sql: string,
  ...values: (string | number)[]
) => sqlite.prepare(sql).all(...values) as Array<Record<string, unknown>>
/** Everything a try could write, but the counter. */
const written = () => ({
  users: rows('SELECT * FROM users'),
  identities: rows('SELECT * FROM user_identities'),
  sessions: rows('SELECT * FROM sessions'),
  categories: rows('SELECT * FROM categories'),
  transactions: rows('SELECT id FROM transactions'),
})
const counted = () => rows('SELECT * FROM sign_in_attempts ORDER BY bucket, who, minute')

function tryCode(
  body: unknown,
  options: { e?: Env; address?: string; raw?: string; host?: string } = {},
): Promise<Response> {
  return invokeAsSession(postReview, options.e ?? env, {
    path: '/api/auth/review',
    method: 'POST',
    ...(options.host ? { host: options.host } : {}),
    ...(options.raw === undefined ? { body } : { rawBody: options.raw }),
    headers: {
      'sec-fetch-site': 'same-origin',
      'cf-connecting-ip': options.address ?? ADDRESS,
      ...(options.raw === undefined ? {} : { 'content-type': 'application/json' }),
    },
  })
}

/** The session cookie's value a sign-in set. */
function tokenOf(response: Response): string {
  const set = response.headers.getSetCookie().find((cookie) => /^[^=]*keel_session=/.test(cookie)) ?? ''
  return (set.split(';', 1)[0] as string).split('=')[1] as string
}

const asSession = (
  handler: Handler,
  token: string,
  path: string,
  method = 'GET',
  e: Env = env,
  body?: unknown,
) =>
  invokeAsSession(handler, e, {
    path,
    method,
    token,
    headers: { 'sec-fetch-site': 'same-origin' },
    ...(body === undefined ? {} : { body }),
  })

/** `e` with one setting absent rather than blank. */
function without(
  e: Env,
  name: keyof Env,
): Env {
  const copy = { ...e }
  delete copy[name]
  return copy
}

const reviewPeople = () =>
  rows("SELECT u.id FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.provider = 'review'")

describe('breaking cases: where the review sign-in does not exist', () => {
  const offs: [string, (e: Env) => Env][] = [
    ['with no code set', (e) => without(e, 'REVIEW_SIGN_IN_CODE')],
    ['with a blank code', (e) => ({ ...e, REVIEW_SIGN_IN_CODE: '   ' })],
    ['with a code shorter than 24 characters', (e) => ({ ...e, REVIEW_SIGN_IN_CODE: CODE.slice(0, 23) })],
    ['with no key to count tries with', (e) => without(e, 'SIGN_IN_RATE_KEY')],
  ]
  it.each(offs)('%s: 404 before anything is read or counted, and the screen is told there is none', async (_, off) => {
    const e = off(env)
    const before = { ...written(), counted: counted() }
    for (const body of [{ code: CODE }, { code: CODE.slice(0, 23) }]) {
      const response = await tryCode(body, { e })
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Not found' })
      expect(response.headers.getSetCookie()).toEqual([])
    }
    expect({ ...written(), counted: counted() }).toEqual(before)
    const ways = await invokeAsSession(getWays, e, { path: '/api/auth/ways' })
    expect(await ways.json()).toMatchObject({ review: false })
  })

  it('at the old address, with the code set and the right code sent', async () => {
    const before = { ...written(), counted: counted() }
    const response = await invokeExpenseApiRoute({
      handler: postReview,
      repo: createD1ExpenseRepository(env),
      env: { ...env, SESSION_HOSTS: '' },
      url: 'https://keel.example/api/auth/review',
      method: 'POST',
      body: { code: CODE },
      host: 'as-given',
      extraHeaders: { 'sec-fetch-site': 'same-origin' },
    })
    expect(response.status).toBe(404)
    expect({ ...written(), counted: counted() }).toEqual(before)
  })

  it('the screen is told there is one only while it is', async () => {
    const ways = await invokeAsSession(getWays, env, { path: '/api/auth/ways' })
    expect(await ways.json()).toMatchObject({ review: true })
  })
})

describe('breaking cases: a wrong try', () => {
  const WRONG: [string, unknown, string?][] = [
    ['a wrong code', { code: 'not-the-code-at-all-but-long-enough' }],
    ['the code with one letter changed', { code: `${CODE.slice(0, -1)}x` }],
    ['the code cut short', { code: CODE.slice(0, -1) }],
    ['the code with more after it', { code: `${CODE}x` }],
    ['the code with a space after it', { code: `${CODE} ` }],
    ['the code in capitals', { code: CODE.toUpperCase() }],
    ['an empty code', { code: '' }],
    ['no code', {}],
    ['a code that is a number', { code: 12345 }],
    ['the code beside a field the route does not take', { code: CODE, email: 'a@example.com' }],
    ['the code with a surface that does not exist', { code: CODE, surface: 'watch' }],
    ['a list', [CODE]],
    ['the code alone, not in an object', CODE],
    ['null', null],
    ['text that is not JSON', undefined, `code=${CODE}`],
    ['nothing at all', undefined, ''],
  ]
  it.each(WRONG)('%s: 401, the same answer, and nothing written but the count', async (_, body, raw) => {
    const before = written()
    const response = await tryCode(body, raw === undefined ? {} : { raw })
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'That code didn’t work', code: 'wrong_code' })
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(response.headers.getSetCookie()).toEqual([])
    expect(written()).toEqual(before)
    expect(counted().filter((row) => row.bucket === 'review' && row.who !== '*')).toEqual([
      expect.objectContaining({ n: 1 }),
    ])
  })

  it('a body too large to be a try is refused unread', async () => {
    const response = await tryCode({ code: 'x'.repeat(2000) })
    expect(response.status).toBe(413)
  })
})

describe('breaking cases: five tries a minute from one address, sixty wrong ones from everyone', () => {
  /** The 12 addresses of a stranger who spends every wrong try there is in a minute: 5 each is the 60 of everyone. */
  const STRANGER = Array.from({ length: 12 }, (_, i) => `198.51.100.${i + 1}`)
  const wrong = (address = ADDRESS) => tryCode({ code: 'wrong' }, { address })

  it('the sixth wrong try from one address is a 429, and writes nothing at all', async () => {
    for (let i = 0; i < 5; i++) expect((await wrong()).status).toBe(401)
    const before = { ...written(), counted: counted() }
    const refused = await wrong()
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    expect({ ...written(), counted: counted() }).toEqual(before)
    // Another address, and the next minute, are let in.
    expect((await wrong('203.0.113.99')).status).toBe(401)
    vi.setSystemTime(new Date(NOW.getTime() + 60_000))
    expect((await wrong()).status).toBe(401)
  })

  it('the sixty-first wrong try in a minute is a 429 from any address', async () => {
    for (const address of STRANGER) for (let i = 0; i < 5; i++) expect((await wrong(address)).status).toBe(401)
    expect((await wrong('203.0.113.99')).status).toBe(429)
  })

  it('only an address’s own tries hold it: once every other address has spent the sixty, the reviewer’s still gets in', async () => {
    for (const address of STRANGER) for (let i = 0; i < 5; i++) await wrong(address)
    expect((await wrong(ADDRESS)).status).toBe(429)
    expect((await tryCode({ code: CODE }, { address: ADDRESS })).status).toBe(200)
    expect((await tryCode({ code: CODE }, { address: '2001:db8:1:2::7' })).status).toBe(200)
    // The stranger's own addresses are held, right code or not.
    expect((await tryCode({ code: CODE }, { address: STRANGER[0] ?? ADDRESS })).status).toBe(429)
  })

  it('the right code is never counted', async () => {
    for (let i = 0; i < 8; i++) expect((await tryCode({ code: CODE })).status).toBe(200)
    expect(counted()).toEqual([])
    // Nor does it use up a try of an address that has had wrong ones.
    for (let i = 0; i < 4; i++) expect((await wrong()).status).toBe(401)
    expect((await tryCode({ code: CODE })).status).toBe(200)
    expect((await wrong()).status).toBe(401)
    expect((await wrong()).status).toBe(429)
  })

  it('an address past its five learns nothing until its minute is over: the right code is a 429 too, writing nothing', async () => {
    for (let i = 0; i < 5; i++) expect((await wrong()).status).toBe(401)
    const before = { ...written(), counted: counted() }
    for (const code of [CODE, 'wrong', `${CODE}x`]) {
      const held = await tryCode({ code })
      expect(held.status).toBe(429)
      expect(await held.json()).toEqual({ error: 'Too many attempts. Wait a minute and try again.' })
    }
    expect((await tryCode(undefined, { raw: 'not JSON' })).status).toBe(429)
    expect({ ...written(), counted: counted() }).toEqual(before)
    vi.setSystemTime(new Date(NOW.getTime() + 60_000))
    expect((await tryCode({ code: CODE })).status).toBe(200)
  })

  it('tries sent all at once from one address have the code compared five times, no more', async () => {
    const digest = vi.spyOn(crypto.subtle, 'digest')
    const answers = await Promise.all(Array.from({ length: 20 }, () => wrong()))
    expect(answers.map((answer) => answer.status).sort()).toEqual([
      ...Array<number>(5).fill(401),
      ...Array<number>(15).fill(429),
    ])
    // Each compare hashes both codes.
    expect(digest).toHaveBeenCalledTimes(5 * 2)
  })

  it('past the sixty, a wrong try still counts against its own address', async () => {
    for (const address of STRANGER) for (let i = 0; i < 5; i++) await wrong(address)
    for (let i = 0; i < 5; i++) expect((await wrong()).status).toBe(429)
    expect((await tryCode({ code: CODE })).status).toBe(429)
  })

  it('keeps no address, only a keyed hash of it', async () => {
    await wrong()
    expect(JSON.stringify(counted())).not.toContain(ADDRESS)
  })
})

describe('breaking cases: clearing the code ends the reviewer’s sessions', () => {
  it('at their next request, for good, while anybody else’s goes on', async () => {
    const reviewer = tokenOf(await tryCode({ code: CODE }))
    const found = await findOrCreateUser(env.DB, {
      provider: 'google',
      subject: 'google-sub-1',
      email: 'someone@example.com',
      emailVerified: true,
      hostedDomain: null,
      emailIsRelay: false,
      appleTeamId: null,
      refreshToken: null,
    })
    const someone = (
      await createSession(env.DB, {
        userId: found.kind === 'refused' ? 0 : found.userId,
        provider: 'google',
        surface: 'web',
      })
    ).token
    expect((await asSession(getStatus, reviewer, '/api/access/status')).status).toBe(200)

    for (const e of [
      without(env, 'REVIEW_SIGN_IN_CODE'),
      ...['', CODE.slice(0, 23)].map((code) => ({ ...env, REVIEW_SIGN_IN_CODE: code })),
    ]) {
      const ended = await asSession(getStatus, reviewer, '/api/access/status', 'GET', e)
      expect(ended.status).toBe(401)
      expect(ended.headers.get('www-authenticate')).toBe('Keel-Session-Ended')
      expect((await asSession(getStatus, someone, '/api/access/status', 'GET', e)).status).toBe(200)
    }
    // The code set again, for the next review, does not bring the session back.
    expect((await asSession(getStatus, reviewer, '/api/access/status')).status).toBe(401)
    expect(rows("SELECT ended_why FROM sessions WHERE provider LIKE 'review%'")).toEqual([{ ended_why: 'signed-out' }])
  })
})

describe('the right code', () => {
  it('signs the review person in, made and filled from the demo file, started and not entitled', async () => {
    const response = await tryCode({ code: CODE })
    expect(response.status).toBe(200)
    const answer = await response.json<{ account: string; isNew: boolean }>()
    expect(answer).toMatchObject({ ok: true, isNew: false })
    expect(answer.account).toMatch(/^u[1-9][0-9]*$/)
    expect(rows("SELECT provider, subject, is_first, email FROM user_identities WHERE provider = 'review'")).toEqual([
      { provider: 'review', subject: 'reviewer', is_first: 1, email: null },
    ])

    const owner = answer.account
    const demo = demoDataset(NOW)
    expect(rows('SELECT name FROM categories WHERE owner = ? ORDER BY name', owner)).toEqual(
      demo.categories.map(({ name }) => ({ name })).sort((a, b) => a.name.localeCompare(b.name)),
    )
    expect(rows('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?', owner)).toEqual([
      { n: demo.transactions.length },
    ])
    const [newest] = rows('SELECT MAX(budget_month) AS m, MAX(date) AS d FROM transactions WHERE owner = ?', owner)
    expect(newest?.m).toBe('2027-03')
    expect(String(newest?.d)).toMatch(/^2027-03-(0[1-9]|10)$/)
    // Nothing of anybody else's: every row the ledger points at is its own.
    expect(
      rows(
        `SELECT COUNT(*) AS n FROM transactions t JOIN categories c ON c.id = t.category_id JOIN accounts a ON a.id = t.account_id
         WHERE t.owner = ? AND c.owner = t.owner AND a.owner = t.owner`,
        owner,
      ),
    ).toEqual([{ n: demo.transactions.length }])

    const token = tokenOf(response)
    const status = await (await asSession(getStatus, token, '/api/access/status')).json<Record<string, unknown>>()
    expect(status).toMatchObject({ isNew: false, entitlement: { entitled: false } })
    expect(status.signIns).toEqual([expect.objectContaining({ provider: 'review', first: true })])
    const write = await asSession(postCategory, token, '/api/expenses/categories', 'POST', env, {
      name: 'More',
      monthlyBudgetCents: 1000,
      sortOrder: 9,
    })
    expect(write.status).toBe(402)
  })

  it('opens the same person again, whose ledger is filled once', async () => {
    const first = await (await tryCode({ code: CODE })).json<{ account: string }>()
    const before = rows('SELECT COUNT(*) AS n FROM transactions')
    const again = await (await tryCode({ code: CODE })).json<{ account: string }>()
    expect(again.account).toBe(first.account)
    expect(reviewPeople()).toHaveLength(1)
    expect(rows('SELECT COUNT(*) AS n FROM transactions')).toEqual(before)
    expect(rows('SELECT COUNT(*) AS n FROM categories WHERE owner = ?', first.account)).toEqual([{ n: 7 }])
  })

  it('takes the surface the page names, and a web one when it names none', async () => {
    await tryCode({ code: CODE, surface: 'computer' })
    await tryCode({ code: CODE })
    expect(rows("SELECT surface FROM sessions WHERE provider LIKE 'review%' ORDER BY surface")).toEqual([
      { surface: 'computer' },
      { surface: 'web' },
    ])
  })

  it('logs that the reviewer signed in, by number, and a refusal with nothing of the try', async () => {
    await tryCode({ code: 'wrong-and-long-enough-to-matter' })
    await tryCode({ code: CODE })
    const lines = logged.filter((line) => line.includes('sign-in-review'))
    expect(lines).toHaveLength(2)
    expect(lines.join('\n')).not.toContain('wrong-and-long-enough-to-matter')
  })
})

describe('deleting the review account', () => {
  it('needs no proof from the reviewer, and the next sign-in makes a fresh one, filled again', async () => {
    const first = await tryCode({ code: CODE })
    const { account } = await first.json<{ account: string }>()
    const deleted = await asSession(deleteAccount, tokenOf(first), '/api/account', 'DELETE')
    expect(deleted.status).toBe(200)
    expect(rows('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?', account)).toEqual([{ n: 0 }])
    expect(reviewPeople()).toEqual([])

    const again = await (await tryCode({ code: CODE })).json<{ account: string }>()
    expect(again.account).not.toBe(account)
    expect(reviewPeople()).toHaveLength(1)
    expect(rows('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?', again.account)).toEqual([
      { n: demoDataset(NOW).transactions.length },
    ])
  })

  it('nobody else is spared the proof, whatever their sign-in', async () => {
    for (const provider of ['google', 'apple', 'test'] as const) {
      const found = await findOrCreateUser(env.DB, {
        provider,
        subject: `${provider}-sub`,
        email: null,
        emailVerified: false,
        hostedDomain: null,
        emailIsRelay: false,
        appleTeamId: null,
        refreshToken: null,
      })
      if (found.kind === 'refused') throw new Error('refused')
      // A session made as the reviewer's would be still does not make them the reviewer.
      for (const sessionProvider of [provider, (await reviewSessionProvider(env)) ?? '']) {
        const { token } = await createSession(env.DB, {
          userId: found.userId,
          provider: sessionProvider,
          surface: 'web',
        })
        const refused = await asSession(deleteAccount, token, '/api/account', 'DELETE')
        expect(refused.status, `${provider} with a ${sessionProvider} session`).toBe(409)
        expect(await refused.json()).toMatchObject({ code: 'proof_required' })
      }
      expect(rows('SELECT id FROM users WHERE id = ?', found.userId)).toHaveLength(1)
    }
  })
})
