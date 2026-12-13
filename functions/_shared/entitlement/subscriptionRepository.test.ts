// @vitest-environment node
// Which subscriptions Apple may still charge a person for, over the real migrations. Ids are made up.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { stillRenewing } from './subscriptionRepository'

let sqlite: DatabaseSync
let db: D1Database

function addSubscription(
  id: string,
  userId: number | null,
  fields: Record<string, string | number> = {},
): void {
  const row: Record<string, string | number | null> = {
    original_transaction_id: id,
    user_id: userId,
    environment: 'Production',
    product_id: 'example.fake.monthly',
    status: 1,
    expires_at: '2027-03-31T23:59:59.999Z',
    auto_renew: 1,
    in_intro_offer: 0,
    apple_signed_at: '2027-03-01T00:00:00.000Z',
    checked_at: '2027-03-01T00:00:00.000Z',
    bound_at: '2027-02-01T00:00:00.000Z',
    ...fields,
  }
  const names = Object.keys(row)
  sqlite
    .prepare(`INSERT INTO apple_subscriptions (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
    .run(...Object.values(row))
}

beforeEach(() => {
  sqlite = migratedDatabase()
  db = sqliteD1(sqlite)
})

describe('stillRenewing', () => {
  it('lists active, billing retry and grace rows in Production with auto-renew on, and nothing else', async () => {
    addSubscription('0000000000000001', 7, { status: 1 })
    addSubscription('0000000000000002', 7, { status: 3, expires_at: '2027-02-28T00:00:00.000Z' })
    addSubscription('0000000000000003', 7, { status: 4, product_id: 'example.fake.yearly' })
    addSubscription('0000000000000004', 7, { status: 1, auto_renew: 0 })
    addSubscription('0000000000000005', 7, { status: 2 })
    addSubscription('0000000000000006', 7, { status: 5 })
    addSubscription('0000000000000007', 7, { status: 1, environment: 'Sandbox' })
    addSubscription('0000000000000008', 8, { status: 1 })
    addSubscription('0000000000000009', null, { status: 1 })

    expect(await stillRenewing(db, 7)).toEqual([
      { productId: 'example.fake.monthly', renewsAt: '2027-03-31T23:59:59.999Z', status: 1 },
      { productId: 'example.fake.monthly', renewsAt: '2027-02-28T00:00:00.000Z', status: 3 },
      { productId: 'example.fake.yearly', renewsAt: '2027-03-31T23:59:59.999Z', status: 4 },
    ])
    expect(await stillRenewing(db, 9)).toEqual([])
  })

  it('throws when it cannot read, never answering that nothing renews', async () => {
    sqlite.exec('DROP TABLE apple_subscriptions')
    await expect(stillRenewing(db, 7)).rejects.toThrow(/no such table/)
  })
})
