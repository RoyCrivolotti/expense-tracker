// @vitest-environment node
/**
 * Revoking a user removes their access first and their data second. When the second step fails, the user is already
 * revoked, so the same request must be able to run again and finish the purge: it was a 404 that left the data for good.
 */
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDatabase, newStats, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { OTHER, OWNER, createExpenseWorld, pinClock, type World } from '#functions/_shared/testing/expenseWorld.ts'
import { invokeApiRoute } from '#functions/_shared/testing/invokeApiRoute.ts'
import { seedLedger } from '#functions/_shared/testing/seedLedger.ts'
import { onRequestPost as revoke } from './admin/revoke'
import { onRequestPatch as patchGrants } from './admin/users/[email]/grants'

let world: World
let sqlite: DatabaseSync

beforeEach(async () => {
  pinClock('2026-10-15')
  sqlite = migratedDatabase()
  world = createExpenseWorld(sqlite, sqliteD1(sqlite, newStats()))
  await seedLedger(world)
  const asOther: World = {
    ...world,
    call: (
      h,
      o = {},
    ) => world.call(h, { ...o, email: OTHER }),
  }
  await seedLedger(asOther)
})

afterEach(() => {
  vi.useRealTimers()
})

const revokeOther = (email = OTHER) =>
  invokeApiRoute({
    handler: revoke,
    env: world.env,
    url: 'https://expenses.test/api/access/admin/revoke',
    method: 'POST',
    body: { email },
    email: OWNER,
  })

const rowsOf = (
  table: string,
  column = 'owner',
): number => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(OTHER) as { n: number }).n

const status = (): string | undefined =>
  (sqlite.prepare('SELECT status FROM allowed_users WHERE email = ?').get(OTHER) as { status: string } | undefined)
    ?.status

describe('revoking a user whose purge failed', () => {
  it('finishes the purge when the request is repeated', async () => {
    let failures = 1
    world.intercept((sql) => {
      if (sql.startsWith('DELETE FROM transactions WHERE owner') && failures-- > 0) throw new Error('D1 is down')
    })

    const first = await revokeOther()
    expect(first.status).toBe(500)
    expect(status()).toBe('revoked')
    expect(rowsOf('transactions')).toBeGreaterThan(0)

    const again = await revokeOther()

    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ email: OTHER, revoked: true, dataPurged: true })
    expect(rowsOf('transactions')).toBe(0)
    expect(rowsOf('categories')).toBe(0)
    expect(rowsOf('transaction_attachments')).toBe(0)
    expect(rowsOf('user_group_grants', 'email')).toBe(0)
  })

  it('can be repeated once more without harm, and leaves the other owner alone', async () => {
    expect((await revokeOther()).status).toBe(200)
    const ownersRows = (
      sqlite.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?').get(OWNER) as { n: number }
    ).n

    expect((await revokeOther()).status).toBe(200)

    expect(
      (sqlite.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?').get(OWNER) as { n: number }).n,
    ).toBe(ownersRows)
  })

  it('is still a 404 for an address that was never allowed', async () => {
    expect((await revokeOther('nobody@example.com')).status).toBe(404)
  })

  it('still refuses to revoke the owner', async () => {
    expect((await revokeOther(OWNER)).status).toBe(400)
  })
})

describe('switching the expenses group off for a user whose purge failed', () => {
  const switchOff = () =>
    invokeApiRoute({
      handler: patchGrants,
      env: world.env,
      url: `https://expenses.test/api/access/admin/users/${OTHER}/grants`,
      method: 'PATCH',
      params: { email: OTHER },
      body: { groups: { expenses: false } },
      email: OWNER,
    })

  it('finishes the purge when the request is repeated', async () => {
    let failures = 1
    world.intercept((sql) => {
      if (sql.startsWith('DELETE FROM transactions WHERE owner') && failures-- > 0) throw new Error('D1 is down')
    })

    expect((await switchOff()).status).toBe(500)
    expect(rowsOf('user_group_grants', 'email')).toBe(0)
    expect(rowsOf('transactions')).toBeGreaterThan(0)

    expect((await switchOff()).status).toBe(200)

    expect(rowsOf('transactions')).toBe(0)
    expect(rowsOf('categories')).toBe(0)
    expect(status()).toBe('active')
  })

  it('leaves the other owner’s data alone', async () => {
    const before = (
      sqlite.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?').get(OWNER) as { n: number }
    ).n

    expect((await switchOff()).status).toBe(200)
    expect((await switchOff()).status).toBe(200)

    expect(
      (sqlite.prepare('SELECT COUNT(*) AS n FROM transactions WHERE owner = ?').get(OWNER) as { n: number }).n,
    ).toBe(before)
  })
})
