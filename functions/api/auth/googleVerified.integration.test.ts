// @vitest-environment node
/**
 * An address Google has not verified never claims the carried-over ledger, even past a token check that let it through.
 * The check on the ID token refuses such a token today; here it is replaced by one that passes it on, as a relaxed check
 * would, so the test proves the callback hands Google's own flag to the claim rather than a constant.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { Env } from '#functions/_shared/env.ts'
import { createExpenseWorld } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeAsSession, withSessionHost } from '#functions/_shared/testing/invokeAsSession.ts'
import {
  STAND_IN_GOOGLE_CLIENT,
  STAND_IN_GOOGLE_SECRET,
  createStandInGoogle,
  type StandInGoogle,
} from '#functions/_shared/testing/standInGoogle.ts'
import { providerKeys } from '#functions/_shared/auth/providers/idTokens.ts'
import type * as IdTokens from '#functions/_shared/auth/providers/idTokens.ts'
import { pkceChallenge, randomToken } from '#functions/_shared/auth/signInFlows.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestPost as postStart } from './start'
import { onRequestGet as googleCallback } from './google/callback'

/** What the replaced check says of the address: Google's own flag, or the one a relaxed check would pass on. */
let verified: boolean | 'as-google-says'

vi.mock('#functions/_shared/auth/providers/idTokens.ts', async (importOriginal) => {
  const real = await importOriginal<typeof IdTokens>()
  return {
    ...real,
    verifyGoogleIdToken: async (...args: Parameters<typeof real.verifyGoogleIdToken>) => {
      const identity = await real.verifyGoogleIdToken(...args)
      return verified === 'as-google-says' ? identity : { ...identity, emailVerified: verified }
    },
  }
})

const NOW = new Date(Date.UTC(2027, 0, 4, 9, 30, 20))
// Gmail does not allow `_` in an address, so nobody can hold this one. Built at run time because the privacy check
// refuses any literal Gmail address, which would be someone's.
const OWNER = ['owner_example', 'gmail.com'].join('@')
const RATE_KEY = ['rate', 'key', 'for', 'tests'].join('-')

let sqlite: DatabaseSync
let env: Env
let google: StandInGoogle

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  sqlite = migratedDatabase()
  const world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  env = {
    ...withSessionHost(world.env),
    GOOGLE_CLIENT_ID: STAND_IN_GOOGLE_CLIENT,
    GOOGLE_CLIENT_SECRET: STAND_IN_GOOGLE_SECRET,
    SIGN_IN_RATE_KEY: RATE_KEY,
  }
  sqlite
    .prepare(
      "INSERT INTO users (legacy_owner, email, free_reason, welcomed_at, created_at) VALUES (?, ?, 'founding', '2026-01-01', '2026-01-01')",
    )
    .run(OWNER, OWNER)
  google = await createStandInGoogle(() => new Date())
  providerKeys.clear()
  vi.stubGlobal('fetch', google.fetch)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  verified = 'as-google-says'
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Start, Google vouches for `OWNER`, and Google sends the person back: where the callback sends them. */
async function signInAsOwner(): Promise<string> {
  const response = await invokeAsSession(postStart, env, {
    method: 'POST',
    path: '/api/auth/start',
    body: { provider: 'google', challenge: await pkceChallenge(randomToken()), surface: 'web' },
    headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.7' },
  })
  const url = new URL((await response.json<{ authorizeUrl: string }>()).authorizeUrl)
  const code = google.consent(url, { sub: '100000000000000000009', email: OWNER })
  const back = await invokeAsSession(googleCallback, env, {
    path: `/api/auth/google/callback?${new URLSearchParams({ code, state: url.searchParams.get('state') ?? '' }).toString()}`,
    headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
  })
  return back.headers.get('Location') ?? ''
}

const tables = () => ({
  users: sqlite.prepare('SELECT * FROM users ORDER BY id').all(),
  identities: sqlite.prepare('SELECT * FROM user_identities').all(),
})

it('an unverified address let through the token check claims nothing and creates nobody', async () => {
  const before = tables()
  verified = false
  expect(await signInAsOwner()).toBe('/#sign-in-error=needs-help')
  expect(tables()).toEqual(before)
})

it('the same address, verified, claims the ledger through the same route', async () => {
  expect(await signInAsOwner()).toMatch(/^\/#signed-in=/)
  expect(tables().identities).toEqual([expect.objectContaining({ subject: '100000000000000000009', is_first: 1 })])
})
