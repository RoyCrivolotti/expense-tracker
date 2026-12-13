// @vitest-environment node
/**
 * The status answer at the old address, byte for byte. The snapshots below were taken from `main` before the app's own
 * sessions existed, and nothing on that path may change them: the page reads a missing `via` as the old address, and
 * a missing `entitlement` there must never turn the app read-only. Each case runs with `SESSION_HOSTS` unset and with
 * it naming another host, since both leave this host on Cloudflare Access.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OTHER, OWNER, createExpenseWorld, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { onRequestGet as getStatus } from './status'

const PENDING = 'pending@example.com'
const REJECTED = 'rejected@example.com'
const NOBODY = 'nobody@example.com'

let world: World

beforeEach(() => {
  const sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  const request = sqlite.prepare(
    "INSERT INTO access_requests (id, email, requested_at, status, token_hash, expires_at) VALUES (?, ?, '2026-11-02 10:00:00', ?, 'x', '2026-12-02 10:00:00')",
  )
  request.run('r1', PENDING, 'pending')
  request.run('r2', REJECTED, 'rejected')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

async function answer(
  email: string,
  sessionHosts?: string,
): Promise<string> {
  if (sessionHosts !== undefined) world.env.SESSION_HOSTS = sessionHosts
  const response = await world.call(getStatus, { path: '/../access/status', email })
  const headers = [...response.headers.entries()].map(([name, value]) => `${name}: ${value}`).join('\n')
  return `${response.status}\n${headers}\n\n${await response.text()}`
}

describe.each([
  ['unset', undefined],
  ['naming another host', 'keel.example'],
])('GET /api/access/status at the old address, SESSION_HOSTS %s', (_name, sessionHosts) => {
  it('answers the owner as main does', async () => {
    expect(await answer(OWNER, sessionHosts)).toMatchInlineSnapshot(`
      "200
      cache-control: private, no-store
      content-type: application/json; charset=utf-8
      x-content-type-options: nosniff

      {"status":"allowed","email":"alex@example.com","groups":{"expenses":true,"finance":true,"legacy":true,"oncall":true},"isOwner":true,"pendingCount":1}"
    `)
  })

  it('answers an approved person as main does', async () => {
    expect(await answer(OTHER, sessionHosts)).toMatchInlineSnapshot(`
      "200
      cache-control: private, no-store
      content-type: application/json; charset=utf-8
      x-content-type-options: nosniff

      {"status":"allowed","email":"sam@example.com","groups":{"expenses":true,"finance":false,"legacy":false,"oncall":false}}"
    `)
  })

  it('answers someone waiting, someone refused and a stranger as main does', async () => {
    expect(await answer(PENDING, sessionHosts)).toMatchInlineSnapshot(`
      "200
      cache-control: private, no-store
      content-type: application/json; charset=utf-8
      x-content-type-options: nosniff

      {"status":"pending","email":"pending@example.com","requestedAt":"2026-11-02 10:00:00"}"
    `)
    expect(await answer(REJECTED, sessionHosts)).toMatchInlineSnapshot(`
      "200
      cache-control: private, no-store
      content-type: application/json; charset=utf-8
      x-content-type-options: nosniff

      {"status":"rejected","email":"rejected@example.com","requestedAt":"2026-11-02 10:00:00"}"
    `)
    expect(await answer(NOBODY, sessionHosts)).toMatchInlineSnapshot(`
      "200
      cache-control: private, no-store
      content-type: application/json; charset=utf-8
      x-content-type-options: nosniff

      {"status":"none","email":"nobody@example.com"}"
    `)
  })

  it('reads no table of the app’s own sign-in', async () => {
    world.clearLog()
    await answer(OWNER, sessionHosts)
    expect(world.log.filter((sql) => /\b(users|sessions|user_identities)\b/.test(sql))).toEqual([])
  })
})
