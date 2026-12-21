// @vitest-environment node
// The people table read through D1, over the real migrations. Every address is invented.
import { describe, expect, it } from 'vitest'
import { applyMigration, migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'
import { ownerOf } from '#src/domain/users.ts'
import { createD1UserRepository } from './d1UserRepository'

function repository() {
  const db = migratedDatabase('0048')
  db.exec('DELETE FROM settings')
  db.prepare("INSERT INTO allowed_users (email, status) VALUES ('ana@example.com', 'active')").run()
  applyMigration(db, '0049_users_and_sessions.sql')
  applyMigration(db, '0054_free_month.sql')
  // Someone who signed up later: no address the ledger is keyed by, started, not free.
  db.prepare(
    "INSERT INTO users (email, welcomed_at, created_at) VALUES ('new@example.com', '2027-02-01 10:00:00', '2027-02-01 09:00:00')",
  ).run()
  return createD1UserRepository({ DB: sqliteD1(db) })
}

describe('d1UserRepository', () => {
  it('reads a carried-over row as a User', async () => {
    const user = await repository().findUser(1)
    const seededAt = user?.welcomedAt
    expect(seededAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(user).toEqual({
      id: 1,
      legacyOwner: 'ana@example.com',
      email: 'ana@example.com',
      freeReason: 'founding',
      notEntitledSince: null,
      welcomedAt: seededAt,
      freeMonthBeganAt: null,
      createdAt: seededAt,
    })
  })

  it('reads a later row as a User', async () => {
    expect(await repository().findUser(2)).toEqual({
      id: 2,
      legacyOwner: null,
      email: 'new@example.com',
      freeReason: null,
      notEntitledSince: null,
      welcomedAt: '2027-02-01 10:00:00',
      freeMonthBeganAt: null,
      createdAt: '2027-02-01 09:00:00',
    })
  })

  it('finds nobody for a number no row has', async () => {
    expect(await repository().findUser(99)).toBeNull()
  })

  it('finds each person by their owner, in both forms', async () => {
    const repo = repository()
    for (const id of [1, 2]) {
      const user = await repo.findUser(id)
      expect(user).not.toBeNull()
      expect(await repo.findByOwner(ownerOf(user!))).toEqual(user)
    }
    expect(await repo.findByOwner('ana@example.com')).toMatchObject({ id: 1 })
    expect(await repo.findByOwner('u2')).toMatchObject({ id: 2 })
  })

  it('does not answer a carried-over row to its number, whose data is keyed by the address', async () => {
    expect(await repository().findByOwner('u1')).toBeNull()
  })

  it('finds nobody for an address or a number that has no row', async () => {
    const repo = repository()
    expect(await repo.findByOwner('new@example.com')).toBeNull()
    expect(await repo.findByOwner('u99')).toBeNull()
    expect(await repo.findByOwner('')).toBeNull()
  })
})
