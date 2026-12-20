// @vitest-environment node
/**
 * Deleting one's own account, through the real middleware over the real migrations. The breaking cases come first: who
 * must not be able to delete an account, and what must not be said when it failed. Several people are in the database
 * with something in every table (`peopleKit.ts`), and everyone here is invented.
 */
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createD1ExpenseRepository } from '#functions/_shared/adapters/d1ExpenseRepository.ts'
import { PROOF_LIFETIME_MS, stampProof } from '#functions/_shared/auth/proof.ts'
import { APPLE_REVOKE_URL } from '#functions/_shared/auth/providers/providerCalls.ts'
import { createSession, endAllSessions, hashSessionToken, type Surface } from '#functions/_shared/auth/sessions.ts'
import type { Env } from '#functions/_shared/env.ts'
import { OWNER, createExpenseWorld } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import { invokeExpenseApiRoute } from '#functions/_shared/testing/invokeExpenseApiRoute.ts'
import { everything, rowsNamed, seedPerson, seedSubscription } from '#functions/_shared/testing/peopleKit.ts'
import { photoBucket, type PhotoBucket } from '#functions/_shared/testing/peopleLedger.ts'
import { createStandInApple } from '#functions/_shared/testing/standInApple.ts'
import { onRequestGet as getReference } from '#functions/api/expenses/reference.ts'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestDelete, onRequestGet } from './index'

const NOW = new Date('2027-05-01T10:00:00.000Z')
/** A ledger from before the app had its own sign-in. */
const ANA = { id: 3, n: 3, legacyOwner: 'ana@example.com', email: 'ana@example.com', free: 'founding' }
const BEN = { id: 7, n: 4 }
/** Her number starts like Ben's. */
const CLEO = { id: 70, n: 5, free: 'family' }

let sqlite: DatabaseSync
let photos: PhotoBucket
let env: Env
/** What Apple is asked to end, and how it answers. */
let revoked: string[]
let appleAnswers: () => Response
let logged: string[]

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  sqlite.exec('DELETE FROM settings; DELETE FROM users')
  photos = photoBucket()
  for (const { n, ...person } of [ANA, BEN, CLEO]) seedPerson(sqlite, photos, person, n)
  const apple = await createStandInApple(() => new Date())
  const world = createExpenseWorld(sqlite, sqliteD1(sqlite))
  env = { ...withSessionHost(world.env), ...apple.settings, RECEIPTS: photos.bucket }
  revoked = []
  appleAnswers = () => new Response('')
  const fetchStandIn: typeof fetch = (
    input,
    init,
  ) => {
    expect(input).toBe(APPLE_REVOKE_URL)
    revoked.push(String((init?.body as URLSearchParams).get('token')))
    return Promise.resolve(appleAnswers())
  }
  vi.stubGlobal('fetch', fetchStandIn)
  logged = []
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(JSON.stringify(args)))
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const state = () => ({ rows: everything(sqlite), photos: [...photos.keys].sort() })
const firstOf = (n: number) => ({ provider: 'google', subject: `google-sub-${n}` })

async function signIn(
  userId: number,
  surface: Surface = 'web',
): Promise<string> {
  return (await createSession(env.DB, { userId, provider: 'google', surface })).token
}

/** A session of the person that has just been confirmed with their first sign-in. */
async function confirmed(
  { id, n }: { id: number; n: number },
  at = new Date(),
): Promise<string> {
  const token = await signIn(id)
  expect(await stampProof(env.DB, await hashSessionToken(token), firstOf(n), at)).toBe(true)
  return token
}

const del = (
  token: string | null,
  rest: { body?: unknown; rawBody?: BodyInit; headers?: Record<string, string>; host?: string } = {},
  e = env,
) => invokeAsSession(onRequestDelete, e, { method: 'DELETE', path: '/api/account', token, ...rest })
const ask = (token: string | null) => invokeAsSession(onRequestGet, env, { path: '/api/account', token })
const isThere = (id: number) => sqlite.prepare('SELECT 1 FROM users WHERE id = ?').get(id) !== undefined

/** The answer is `status` and `code`, and every row, photo and Apple sign-in is as it was. */
async function refused(
  attempt: () => Promise<Response>,
  status: number,
  code: string | undefined,
): Promise<Response> {
  const before = state()
  const response = await attempt()
  expect(response.status).toBe(status)
  const body = await response.clone().json<{ code?: string; error: string }>()
  expect(body.code).toBe(code)
  // A setting that is missing or broken is the operator's to mend, and named in the log alone.
  if (code === 'not_set_up') expect(body.error).toBe('Deleting an account is not available right now')
  expect(response.headers.getSetCookie()).toEqual([])
  expect(state()).toEqual(before)
  expect(revoked).toEqual([])
  return response
}

function without(setting: keyof Env): Env {
  const rest = { ...env }
  delete rest[setting]
  return rest
}

/** `env` whose batches go through `batch` instead. */
function batching(batch: (send: () => Promise<unknown>) => Promise<unknown>): Env {
  const db = env.DB
  const through = (statements: D1PreparedStatement[]) => batch(() => db.batch(statements))
  return { ...env, DB: { prepare: db.prepare.bind(db), batch: through } as unknown as D1Database }
}

describe('breaking cases: without a fresh proof from the first sign-in nobody is deleted', () => {
  it('a live session alone is not enough, whatever it sends', async () => {
    const token = await signIn(BEN.id)
    await refused(() => del(token), 409, 'proof_required')
    await refused(
      () => del(token, { body: { confirm: 'DELETE', proof: true, userId: BEN.id } }),
      400,
      'body_not_allowed',
    )
  })

  it('and is told nothing else, not even that the account could not be deleted anyway', async () => {
    const token = await signIn(ANA.id)
    await refused(() => del(token), 409, 'proof_required')
  })

  it('a proof made in another session of theirs does not count', async () => {
    await confirmed(BEN)
    const other = await signIn(BEN.id)
    await refused(() => del(other), 409, 'proof_required')
  })

  it('somebody else’s proof does not count, and the body cannot name another person', async () => {
    const cleos = await confirmed(CLEO)
    const bens = await signIn(BEN.id)
    await refused(() => del(bens), 409, 'proof_required')
    await refused(() => del(cleos, { body: { userId: BEN.id, account: 'u7' } }), 400, 'body_not_allowed')
    expect((await del(cleos)).status).toBe(200)
    expect([isThere(BEN.id), isThere(CLEO.id)]).toEqual([true, false])
  })

  it('any body at all is refused, and the proof stays for a try without one', async () => {
    const token = await confirmed(BEN)
    for (const body of [{}, 'DELETE', ' ']) await refused(() => del(token, { body }), 400, 'body_not_allowed')
    // Only spaces and a line end, as they are sent: still a body.
    const json = { 'content-type': 'application/json' }
    await refused(() => del(token, { rawBody: ' \n ', headers: json }), 400, 'body_not_allowed')
    expect((await del(token)).status).toBe(200)
    expect(isThere(BEN.id)).toBe(false)
  })

  it('a proof ten minutes old does not count, and one a moment younger does', async () => {
    const token = await confirmed(BEN)
    vi.setSystemTime(NOW.getTime() + PROOF_LIFETIME_MS)
    await refused(() => del(token), 409, 'proof_required')
    vi.setSystemTime(NOW.getTime() + PROOF_LIFETIME_MS - 1)
    expect((await del(token)).status).toBe(200)
  })

  it('a proof with a sign-in that is not the first does not count, however it got onto the session', async () => {
    const token = await signIn(BEN.id)
    const hash = await hashSessionToken(token)
    expect(await stampProof(env.DB, hash, { provider: 'apple', subject: 'apple-sub-4' }, NOW)).toBe(false)
    const stamp = 'UPDATE sessions SET proved_at = ?, proved_provider = ?, proved_subject = ? WHERE token_hash = ?'
    for (const [provider, subject] of [
      ['apple', 'apple-sub-4'],
      ['google', 'google-sub-5'],
    ] as const) {
      sqlite.prepare(stamp).run(NOW.toISOString(), provider, subject, hash)
      await refused(() => del(token), 409, 'proof_required')
    }
  })

  it('a proof used up or ended between the look and the batch deletes nobody', async () => {
    for (const meanwhile of ['UPDATE sessions SET proved_at = NULL', "UPDATE sessions SET ended_at = '2027-05-01'"]) {
      const token = await confirmed(BEN)
      let after: unknown
      const racing = batching((send) => {
        sqlite.exec(meanwhile)
        after = state()
        return send()
      })
      const response = await del(token, {}, racing)
      expect([response.status, await response.json()]).toMatchObject([409, { code: 'proof_required' }])
      expect(state()).toEqual(after)
    }
  })

  it('no session, an ended one and one that ran out are refused before the route', async () => {
    await refused(() => del(null), 401, undefined)
    const token = await confirmed(BEN)
    await endAllSessions(env.DB, BEN.id, 'everywhere').run()
    const response = await refused(() => del(token), 401, 'everywhere')
    expect(response.headers.get('www-authenticate')).toBe('Keel-Session-Ended')
  })

  it('a page of another site cannot send it', async () => {
    const token = await confirmed(BEN)
    for (const site of ['cross-site', 'same-site']) {
      await refused(() => del(token, { headers: { 'sec-fetch-site': site } }), 403, undefined)
    }
  })

  it('does not exist at the old address, with a session, a proof and today’s headers', async () => {
    const token = await confirmed(BEN)
    const headers = { 'cf-access-authenticated-user-email': OWNER }
    await refused(() => del(token, { host: 'expenses.test', headers }), 404, undefined)
    for (const [method, handler] of [
      ['DELETE', onRequestDelete],
      ['GET', onRequestGet],
    ] as const) {
      const repo = createD1ExpenseRepository(env)
      const url = 'http://localhost/api/account'
      const response = await invokeExpenseApiRoute({ handler, repo, env, url, method, email: OWNER })
      expect(response.status, method).toBe(404)
    }
    // And the old address's header means nothing on the new one.
    await refused(() => del(null, { headers }), 401, undefined)
  })
})

describe('breaking cases: who cannot be deleted here', () => {
  it('a ledger from the old address, with its proof kept for something else', async () => {
    const token = await confirmed(ANA)
    await refused(() => del(token), 409, 'carried_over')
    await refused(() => del(token), 409, 'carried_over')
  })

  it('someone whose photos or Apple sign-in could not be dealt with, since a setting is missing', async () => {
    const token = await confirmed(BEN)
    await refused(() => del(token, {}, without('RECEIPTS')), 503, 'not_set_up')
    expect(logged.join()).toContain('RECEIPTS')
    for (const setting of ['APPLE_SERVICES_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'] as const) {
      await refused(() => del(token, {}, { ...env, [setting]: ' ' }), 503, 'not_set_up')
      expect(logged.join()).toContain(setting)
    }
    await refused(() => del(token, {}, { ...env, APPLE_PRIVATE_KEY: 'not a key' }), 503, 'not_set_up')
    expect(logged.join()).toContain('APPLE_PRIVATE_KEY is not')
    expect((await del(token)).status).toBe(200)
  })

  it('Apple’s settings do not matter to someone who has no Apple sign-in', async () => {
    sqlite.exec("DELETE FROM user_identities WHERE user_id = 7 AND provider = 'apple'")
    const response = await del(await confirmed(BEN), {}, without('APPLE_TEAM_ID'))
    expect(await response.json()).toMatchObject({ ok: true, appleTold: true })
  })
})

describe('breaking cases: what is said when it fails', () => {
  it('a batch that fails says that nothing was deleted, keeps the proof, and the next try succeeds', async () => {
    const token = await confirmed(BEN)
    const down = batching(() => Promise.reject(new Error('D1 is down at u7')))
    const response = await refused(() => del(token, {}, down), 500, 'nothing_deleted')
    expect(await response.text()).not.toContain('D1 is down')
    expect((await del(token)).status).toBe(200)
  })

  it('a batch that was committed while its reply was lost is a deletion', async () => {
    const token = await confirmed(BEN)
    const lost = batching(async (send) => {
      await send()
      throw new Error('Network connection lost.')
    })
    const response = await del(token, {}, lost)
    expect([response.status, await response.json()]).toMatchObject([200, { ok: true, photosLeft: 0, appleTold: true }])
    expect([...photos.keys].filter((key) => key.startsWith('u7/'))).toEqual([])
  })

  it.each([
    ['only its first read after it fails', 1, 401, 'removed'],
    ['nothing can be read after it', 99, 500, undefined],
  ])('never says that nothing was deleted when the reply is lost and %s', async (_what, failing, status, code) => {
    const token = await confirmed(BEN)
    let reads = 0
    let committed = false
    const db = env.DB
    const DB = {
      prepare: (sql: string) => {
        if (committed && (reads += 1) <= failing) throw new Error('D1 is down')
        return db.prepare(sql)
      },
      batch: async (statements: D1PreparedStatement[]) => {
        await db.batch(statements)
        committed = true
        throw new Error('Network connection lost.')
      },
    } as unknown as D1Database
    const response = await del(token, {}, { ...env, DB })
    expect(response.status).toBe(status)
    expect((await response.json<{ code?: string }>()).code).toBe(code)
    expect(isThere(BEN.id)).toBe(false)
  })

  it('two at once delete once, and neither says that nothing was deleted', async () => {
    const token = await confirmed(BEN)
    const others = [...photos.keys].filter((key) => !key.startsWith('u7/')).sort()
    const answers = await Promise.all([del(token), del(token)])
    const said = await Promise.all(answers.map(async (r) => [r.status, (await r.json<{ code?: string }>()).code]))
    expect(said).toContainEqual([200, undefined])
    for (const one of said) expect([[200, undefined].join(), [401, 'removed'].join()]).toContain(one.join())
    expect([isThere(BEN.id), isThere(CLEO.id), [...photos.keys].sort()]).toEqual([false, true, others])
  })

  it('deleted by another request after this one began, it answers as any later one does, proof or not', async () => {
    for (const person of [BEN, CLEO]) {
      const first = await confirmed(person)
      const second = person === BEN ? await confirmed(person) : await signIn(person.id)
      // The middleware has let the second in when the first deletes them.
      const late: typeof onRequestDelete = async (context) => {
        expect((await del(first)).status).toBe(200)
        return onRequestDelete(context)
      }
      const path = '/api/account'
      const response = await invokeAsSession(late, env, { method: 'DELETE', path, token: second })
      expect([response.status, await response.json()]).toMatchObject([401, { code: 'removed' }])
      expect(response.headers.get('www-authenticate')).toBe('Keel-Session-Ended')
    }
  })

  it('photos the bucket would not delete, and an Apple sign-in Apple would not end, are in the answer', async () => {
    photos.fail = new Error('R2 is down')
    appleAnswers = () => new Response('', { status: 400 })
    const response = await del(await confirmed(BEN))
    expect([response.status, await response.json()]).toMatchObject([200, { ok: true, photosLeft: 6, appleTold: false }])
    expect(isThere(BEN.id)).toBe(false)
  })
})

describe('deleting the account', () => {
  it('leaves nothing of the person after the whole request, and everybody else as they were', async () => {
    const before = everything(sqlite)
    const theirs = rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' })
    expect(theirs.owner_revision).toBe(1)
    const response = await del(await confirmed(BEN))
    expect(response.status).toBe(200)
    expect(Object.entries(rowsNamed(sqlite, { userId: BEN.id, owner: 'u7' })).filter(([, rows]) => rows > 0)).toEqual(
      [],
    )
    for (const person of [ANA, CLEO]) {
      const owner = person === ANA ? ANA.legacyOwner : 'u70'
      expect(rowsNamed(sqlite, { userId: person.id, owner }).transactions).toBe(person.n)
    }
    expect(everything(sqlite).owner_revision).toEqual(before.owner_revision?.filter((row) => !row.includes('"u7"')))
    expect(revoked).toEqual(['refresh-4'])
  })

  it('ends every device: each is told that the account was removed and drops its saved copy', async () => {
    const phone = await signIn(BEN.id, 'ios')
    const computer = await signIn(BEN.id, 'computer')
    const cleos = await signIn(CLEO.id)
    const token = await confirmed(BEN)
    expect((await del(token)).status).toBe(200)
    const read = (session: string) =>
      invokeAsSession(getReference, env, { path: '/api/expenses/reference', token: session })
    for (const session of [phone, computer, token]) {
      const response = await read(session)
      expect([response.status, (await response.json<{ code: string }>()).code]).toEqual([401, 'removed'])
      expect(response.headers.get('www-authenticate')).toBe('Keel-Session-Ended')
    }
    expect((await read(cleos)).status).toBe(200)
    expect((await del(token)).status).toBe(401)
  })

  it('clears both cookies, and no browser keeps the answer', async () => {
    const response = await del(await confirmed(BEN))
    const attributes = 'Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0'
    expect(response.headers.getSetCookie()).toEqual([
      `__Host-keel_session=; ${attributes}`,
      `__Host-keel_seen=; ${attributes}`,
    ])
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('logs the person’s number alone', async () => {
    await del(await confirmed(BEN))
    const log = logged.join('\n')
    expect(log).toContain('"event":"account-delete","outcome":"deleted","user":7')
    for (const secret of ['person-4@example.com', 'google-sub-4', 'refresh-4', 'u7/']) expect(log).not.toContain(secret)
  })
})

describe('what deleting does not stop, before and after', () => {
  it('is asked without a proof, changes nothing, and the deletion says the same', async () => {
    seedSubscription(sqlite, BEN.id, '9000000000000001', {
      environment: 'Sandbox',
      expires: '2027-06-02T00:00:00.000Z',
    })
    seedSubscription(sqlite, CLEO.id, '9000000000000002')
    const left = {
      renewing: [{ productId: 'test_monthly', renewsAt: '2027-06-02T00:00:00.000Z', status: 1 }],
      captureKey: true,
    }
    const token = await confirmed(BEN)
    const before = state()
    const asked = await ask(token)
    expect([asked.status, await asked.json()]).toEqual([200, left])
    expect(state()).toEqual(before)
    expect(await (await del(token)).json()).toEqual({ ok: true, ...left, photosLeft: 0, appleTold: true })
  })

  it.each([
    ['paying', {}, 1],
    ['in grace', { status: 4 }, 1],
    ['a failed card Apple retries', { status: 3 }, 1],
    ['cancelled, with time left', { autoRenew: 0 }, 0],
    ['ended', { status: 2 }, 0],
    ['refunded', { status: 5 }, 0],
  ] as const)('a subscription that is %s', async (_what, fields, listed) => {
    // Cleo has the free mark, which hides a subscription from the status answer and not from this one.
    seedSubscription(sqlite, CLEO.id, '9000000000000001', fields)
    const { renewing } = await (await ask(await signIn(CLEO.id))).json<{ renewing: unknown[] }>()
    expect(renewing).toHaveLength(listed)
  })

  it.each([
    ['never used', null, null, true],
    ['used', null, '2027-04-01', true],
    ['revoked after use', '2027-04-02', '2027-04-01', true],
    ['revoked and never used', '2027-04-02', null, false],
  ])('a capture key %s', async (_what, revokedAt, usedAt, expected) => {
    sqlite.prepare("UPDATE capture_keys SET revoked_at = ?, last_used_at = ? WHERE owner = 'u7'").run(revokedAt, usedAt)
    expect(await (await ask(await signIn(BEN.id))).json()).toMatchObject({ captureKey: expected })
  })

  it('no capture key of their own', async () => {
    sqlite.exec("DELETE FROM capture_keys WHERE owner = 'u7'")
    expect(await (await ask(await signIn(BEN.id))).json()).toEqual({ renewing: [], captureKey: false })
  })

  it('an Apple sign-in that came without a token cannot be ended at Apple, which the answer says', async () => {
    sqlite.exec('UPDATE user_identities SET apple_refresh_token = NULL WHERE user_id = 7')
    expect(await (await del(await confirmed(BEN))).json()).toMatchObject({ ok: true, appleTold: false })
    expect(revoked).toEqual([])
  })
})
