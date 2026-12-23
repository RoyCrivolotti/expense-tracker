// @vitest-environment node
/**
 * The owner's own ledger is never reached through Apple's reviewer's code. The review account is made entitled here, as
 * a Sandbox purchase would make it, so it can write; every route file under `functions/api`, with every method it has, is called as the reviewer, naming the
 * other people's rows by their ids and in its body. Nothing of theirs may change, and no answer may hold anything of
 * theirs. Then the old address, where the owner signs in through Cloudflare Access with no `users` row: with the code
 * set, the code's route, its link and the account routes do not exist there, and every read answers as with no code.
 * Last, a session from an earlier review, under another code, is let in nowhere.
 */
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import type { Env } from '#functions/_shared/env.ts'
import { OWNER, createExpenseWorld, type Handler } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { everything, seedPerson } from '#functions/_shared/testing/peopleKit.ts'
import { photoBucket, seedLedgerOf } from '#functions/_shared/testing/peopleLedger.ts'
import { DEMO_FIXTURE_TEXT } from '#functions/_shared/review/demoFixtureText.ts'
import { isPublicRoute } from '#functions/_shared/auth/publicRoutes.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getStatus } from '../access/status'
import { onRequestPost as postReview } from './review'

const NOW = new Date('2027-03-10T12:00:00.000Z')
const API = join(import.meta.dirname, '..')
// Made at run time: a secret scanner reads a literal token-shaped string as a live secret.
const CODE = ['review', 'code', 'for', 'the', 'tests', 'only'].join('-')
const SETTINGS = {
  REVIEW_SIGN_IN_CODE: CODE,
  SIGN_IN_RATE_KEY: ['rate', 'key', 'for', 'tests'].join('-'),
}
/** A ledger carried over from the old address, as the owner's is, and someone who signed up on the new one. */
const ANA = { id: 3, n: 3, legacyOwner: 'ana@example.com', email: 'ana@example.com', free: 'founding' }
const BEN = { id: 7, n: 4 }
const METHODS = ['Get', 'Post', 'Put', 'Patch', 'Delete'] as const
/** Routes that end the reviewer's own session or account, which the walk needs; their own tests cover them. */
const SKIPPED = new Set([
  'POST /api/auth/sign-out',
  'POST /api/auth/sign-out-everywhere',
  'DELETE /api/account',
  'POST /api/auth/review',
])

interface Route {
  path: string
  param: string | null
  handlers: Partial<Record<(typeof METHODS)[number], Handler>>
}

function routeFiles(dir = API): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return routeFiles(full)
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.startsWith('_') ? [full] : []
  })
}

async function routes(): Promise<Route[]> {
  return Promise.all(
    routeFiles().map(async (file) => {
      const module = (await import(file)) as Record<string, Handler>
      const path = `/api/${relative(API, file)}`.replace(/\.ts$/, '').replace(/\/index$/, '')
      const handlers = Object.fromEntries(
        METHODS.flatMap((method) => (module[`onRequest${method}`] ? [[method, module[`onRequest${method}`]]] : [])),
      )
      return { path, param: /\[(\w+)\]/.exec(path)?.[1] ?? null, handlers }
    }),
  )
}

let sqlite: DatabaseSync
let env: Env

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  // Nothing leaves the machine: a route that would ask Apple or a provider is told the network is down.
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('no network in this test')))
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined)
  }
  sqlite = migratedDatabase()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The columns that say whose a row is. */
const NAMES_A_PERSON = /^(owner|email|who)$|user_id$/

/** Every row that names one of `people`, table by table, and every row of a table that names nobody. */
function theirs(people: { id: number; owner: string; who: string }[]): Record<string, string[]> {
  const all = everything(sqlite)
  const values = new Set(people.flatMap(({ id, owner, who }) => [id, owner, who]))
  return Object.fromEntries(
    Object.entries(all).map(([table, rows]) => {
      const kept = rows.filter((text) => {
        const row = JSON.parse(text) as Record<string, unknown>
        const naming = Object.keys(row).filter(
          (column) => NAMES_A_PERSON.test(column) || (table === 'users' && column === 'id'),
        )
        return naming.length === 0 || naming.some((column) => values.has(row[column] as string | number))
      })
      return [table, kept]
    }),
  )
}

describe("the owner's ledger is safe from the reviewer's code", () => {
  it('no route, called as the reviewer with every method, changes or shows anything of anybody else', async () => {
    sqlite.exec('DELETE FROM settings; DELETE FROM users')
    const photos = photoBucket()
    for (const { n, ...person } of [ANA, BEN]) seedPerson(sqlite, photos, person, n)
    env = { ...withSessionHost(createExpenseWorld(sqlite, sqliteD1(sqlite)).env), ...SETTINGS, RECEIPTS: photos.bucket }
    const people = [
      { id: ANA.id, owner: ANA.legacyOwner, who: `user:${ANA.id}` },
      { id: BEN.id, owner: `u${BEN.id}`, who: `user:${BEN.id}` },
    ]
    const others = new Set(people.flatMap(({ id, owner }) => [id, owner]))
    // Their rows' ids, from every table that has them, to name in paths and bodies.
    const ids = [
      ...new Set(
        Object.values(everything(sqlite)).flatMap((rows) =>
          rows.flatMap((text) => {
            const row = JSON.parse(text) as Record<string, unknown>
            const theirRow = Object.entries(row).some(
              ([column, value]) => NAMES_A_PERSON.test(column) && others.has(value as string),
            )
            return theirRow && typeof row.id === 'number' ? [row.id] : []
          }),
        ),
      ),
    ].sort((a, b) => a - b)
    expect(ids.length).toBeGreaterThan(5)
    // Their words, none of which is in the demo file, so finding one in an answer can only mean it came from them.
    const words = [
      ...new Set(
        [
          'transactions:description',
          'categories:name',
          'accounts:name',
          'labels:name',
          'flags:name',
          'users:email',
        ].flatMap((spec) => {
          const [table, column] = spec.split(':') as [string, string]
          return (
            sqlite.prepare(`SELECT ${column} AS w FROM ${table} WHERE ${column} IS NOT NULL`).all() as { w: string }[]
          ).map(({ w }) => w)
        }),
      ),
    ].filter((word) => word.length >= 4 && !DEMO_FIXTURE_TEXT.includes(word))
    expect(words.length).toBeGreaterThan(5)

    const signedIn = await invokeAsSession(postReview, env, {
      path: '/api/auth/review',
      method: 'POST',
      body: { code: CODE },
      headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7' },
    })
    expect(signedIn.status).toBe(200)
    const token = (signedIn.headers.getSetCookie()[0] ?? '').split(';', 1)[0]?.split('=')[1] ?? ''
    // Entitled, as after a Sandbox purchase, so that a write is refused for whose it is and not for want of a subscription.
    sqlite
      .prepare(
        "UPDATE users SET free_reason = 'test' WHERE id = (SELECT user_id FROM user_identities WHERE provider = 'review')",
      )
      .run()
    const before = theirs(people)

    const pointing = (id: number) => ({
      id,
      ids: ids.slice(0, 20),
      transactionId: id,
      transactionIds: ids.slice(0, 20),
      categoryId: id,
      accountId: id,
      labelId: id,
      labelIds: [id],
      flagId: id,
      planId: id,
      scenarioId: id,
      wealthAccountId: id,
      settledBy: id,
      owner: ANA.legacyOwner,
      email: ANA.email,
      name: 'Reviewer was here',
      description: 'Reviewer was here',
    })
    let calls = 0
    const leaks: string[] = []
    for (const route of await routes()) {
      const values = route.param === null ? [null] : route.param === 'email' ? [ANA.email, 'person-4@example.com'] : ids
      for (const [method, handler] of Object.entries(route.handlers)) {
        if (!handler) continue
        const upper = method.toUpperCase()
        for (const value of values) {
          const path = value === null ? route.path : route.path.replace(/\[\w+\]/, encodeURIComponent(String(value)))
          if (SKIPPED.has(`${upper} ${path}`)) continue
          const bodies = upper === 'GET' || upper === 'DELETE' ? [undefined] : [{}, pointing(Number(value ?? ids[0]))]
          for (const body of bodies) {
            const answer = await invokeAsSession(handler, env, {
              path,
              method: upper,
              token,
              headers: { 'sec-fetch-site': 'same-origin' },
              ...(route.param === null || value === null ? {} : { params: { [route.param]: String(value) } }),
              ...(body === undefined ? {} : { body }),
            })
            calls += 1
            const text = await answer.text()
            expect(answer.status, `${upper} ${path} ended the reviewer's session`).not.toBe(401)
            const found = words.filter((word) => text.includes(word))
            if (found.length > 0) leaks.push(`${upper} ${path}: ${found.join(', ')}`)
          }
        }
      }
    }
    expect(calls).toBeGreaterThan(500)
    expect(leaks).toEqual([])
    expect(theirs(people)).toEqual(before)
    // And the reviewer did write, to their own ledger: the walk was not refused before it reached anything.
    const wrote = sqlite.prepare("SELECT COUNT(*) AS n FROM categories WHERE name = 'Reviewer was here'").get() as {
      n: number
    }
    expect(wrote.n).toBeGreaterThan(0)
  }, 120_000)
})

describe("the owner's ledger at the old address, where they sign in through Cloudflare Access", () => {
  it('has no review route, no link and no account routes, with the code set and the right code sent', async () => {
    const world = createExpenseWorld(sqlite, sqliteD1(sqlite))
    env = { ...world.env, ...SETTINGS }
    for (const [path, method, body] of [
      ['/api/auth/review', 'POST', { code: CODE }],
      ['/api/auth/ways', 'GET', undefined],
      ['/api/account', 'DELETE', undefined],
      ['/api/account', 'GET', undefined],
    ] as const) {
      const answer = await invokeExpenseApiRoute({
        handler: postReview,
        repo: createD1ExpenseRepository(env),
        env,
        url: `https://keel.example${path}`,
        method,
        host: 'as-given',
        extraHeaders: { 'sec-fetch-site': 'same-origin' },
        ...(body === undefined ? {} : { body }),
      })
      expect(answer.status, `${method} ${path}`).toBe(404)
    }
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM user_identities WHERE provider = 'review'").get()).toEqual({
      n: 0,
    })
  })

  it('answers every read of theirs as it does with no code set', async () => {
    const photos = photoBucket()
    seedLedgerOf(sqlite, photos, OWNER, 5)
    sqlite.exec(`DELETE FROM users WHERE legacy_owner = '${OWNER}'`)
    const world = createExpenseWorld(sqlite, sqliteD1(sqlite))
    const without = { ...world.env, RECEIPTS: photos.bucket }
    const withCode = { ...without, ...SETTINGS }
    const ids = (
      sqlite.prepare(`SELECT id FROM transactions WHERE owner = ? ORDER BY id`).all(OWNER) as { id: number }[]
    ).map(({ id }) => id)
    let compared = 0
    for (const route of await routes()) {
      const handler = route.handlers.Get
      if (!handler) continue
      for (const value of route.param === null ? [null] : route.param === 'email' ? [OWNER] : ids.slice(0, 3)) {
        const path = value === null ? route.path : route.path.replace(/\[\w+\]/, encodeURIComponent(String(value)))
        const ask = async (e: Env) => {
          const answer = await invokeExpenseApiRoute({
            handler,
            repo: createD1ExpenseRepository(e),
            env: e,
            url: `https://keel.example${path}`,
            host: 'as-given',
            ...(route.param === null || value === null ? {} : { params: { [route.param]: String(value) } }),
          })
          return `${answer.status} ${(await answer.text()).replace(/"(revision|token|etag)":"[^"]*"/g, '')}`
        }
        expect(await ask(withCode), path).toBe(await ask(without))
        compared += 1
      }
    }
    expect(compared).toBeGreaterThan(30)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE legacy_owner = ?').get(OWNER)).toEqual({ n: 0 })
  })
})

describe('a session from an earlier review is kept out of the next', () => {
  const OTHER_CODE = ['the', 'next', 'review', 'has', 'a', 'code', 'of', 'its', 'own'].join('-')

  async function signInUnder(e: Env): Promise<string> {
    const answer = await invokeAsSession(postReview, e, {
      path: '/api/auth/review',
      method: 'POST',
      body: { code: e.REVIEW_SIGN_IN_CODE },
      headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7' },
    })
    expect(answer.status).toBe(200)
    return (answer.headers.getSetCookie()[0] ?? '').split(';', 1)[0]?.split('=')[1] ?? ''
  }

  /** Every signed-in GET route, asked with `token` under `e`: each answers that the session ended, so the page drops its copy. */
  async function refusedEverywhere(
    e: Env,
    token: string,
  ): Promise<string[]> {
    const letIn: string[] = []
    let asked = 0
    for (const route of await routes()) {
      const handler = route.handlers.Get
      if (!handler) continue
      const path = route.path.replace(/\[\w+\]/, '1')
      // Needing no session, or not there at all on a session host (the access requests are the old address's).
      if (isPublicRoute('GET', path) || (path.startsWith('/api/access/') && path !== '/api/access/status')) continue
      asked += 1
      const answer = await invokeAsSession(handler, e, {
        path,
        token,
        ...(route.param === null ? {} : { params: { [route.param]: '1' } }),
      })
      if (answer.status !== 401 || answer.headers.get('www-authenticate') !== 'Keel-Session-Ended') {
        letIn.push(`${path} ${answer.status}`)
      }
    }
    expect(asked).toBeGreaterThan(25)
    return letIn
  }

  beforeEach(() => {
    env = { ...withSessionHost(createExpenseWorld(sqlite, sqliteD1(sqlite)).env), ...SETTINGS }
  })

  it('code A, then none with no request in between, then code B: refused on every route, for good', async () => {
    const old = await signInUnder(env)
    const next = { ...env, REVIEW_SIGN_IN_CODE: OTHER_CODE }
    expect(await refusedEverywhere(next, old)).toEqual([])
    // The next reviewer gets in, and the old session stays ended even if code A came back.
    const fresh = await signInUnder(next)
    expect((await invokeAsSession(getStatus, next, { path: '/api/access/status', token: fresh })).status).toBe(200)
    expect((await invokeAsSession(getStatus, env, { path: '/api/access/status', token: old })).status).toBe(401)
  })

  it('code A changed straight to code B, with no gap, refuses the old session too', async () => {
    const old = await signInUnder(env)
    expect((await invokeAsSession(getStatus, env, { path: '/api/access/status', token: old })).status).toBe(200)
    const answer = await invokeAsSession(
      getStatus,
      { ...env, REVIEW_SIGN_IN_CODE: OTHER_CODE },
      {
        path: '/api/access/status',
        token: old,
      },
    )
    expect(answer.status).toBe(401)
    expect(answer.headers.get('www-authenticate')).toBe('Keel-Session-Ended')
  })

  it('a session keeps a keyed hash of its code, never the code', async () => {
    await signInUnder(env)
    const stored = sqlite.prepare('SELECT provider FROM sessions').all() as { provider: string }[]
    expect(stored).toHaveLength(1)
    expect(stored[0]?.provider).toMatch(/^review:[0-9a-f]{32}$/)
    expect(JSON.stringify(sqlite.prepare('SELECT * FROM sessions').all())).not.toContain(CODE)
  })
})
