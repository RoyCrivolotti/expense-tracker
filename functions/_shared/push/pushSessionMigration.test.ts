// @vitest-environment node
// The migration that says which session a push subscription was saved in, over a database that already holds devices.
import { describe, expect, it } from 'vitest'
import { createD1PushRepository } from '#functions/_shared/adapters/d1PushRepository.ts'
import { CARRY_NAMED_SUBSCRIPTIONS_SQL, CARRY_SUBSCRIPTIONS_SQL, DROP_REPLACED_SUBSCRIPTIONS_SQL } from './pushSql'
import { applyMigration, migratedDatabase, sqliteD1 } from '#src/testing/sqliteD1.ts'

describe('0051_push_session', () => {
  it('leaves each device as it was, in no session, and it goes on being told things', async () => {
    const db = migratedDatabase('0050')
    db.exec(
      "INSERT INTO push_subscriptions (id, owner, endpoint, p256dh, auth, label, created_at, last_sent_at, last_status) VALUES ('one', 'ana@example.com', 'https://push.example/one', 'k', 'a', 'Phone', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', 201)",
    )
    const before = db.prepare('SELECT * FROM push_subscriptions').get()
    applyMigration(db, '0051_push_session.sql')
    expect(db.prepare('SELECT * FROM push_subscriptions').get()).toEqual({ ...before, session_hash: null })
    const push = createD1PushRepository({ DB: sqliteD1(db) })
    expect(await push.listTargets('ana@example.com', '2036-01-01T00:00:00.000Z')).toHaveLength(1)
    expect(await push.listDevices('ana@example.com', '2036-01-01T00:00:00.000Z')).toMatchObject([{ lastStatus: 201 }])
  })

  it.each([
    ['take up', CARRY_SUBSCRIPTIONS_SQL],
    ['drop', DROP_REPLACED_SUBSCRIPTIONS_SQL],
  ])('lets a sign-in %s the devices of the session it replaces without reading a whole table', (_what, sql) => {
    const plan = JSON.stringify(migratedDatabase().prepare(`EXPLAIN QUERY PLAN ${sql}`).all())
    expect(plan).toContain('idx_sessions_replaces')
    expect(plan).not.toMatch(/SCAN (push_subscriptions|sessions)/)
  })
  it('lets a sign-in take up the devices it names without reading a whole table', () => {
    const plan = JSON.stringify(migratedDatabase().prepare(`EXPLAIN QUERY PLAN ${CARRY_NAMED_SUBSCRIPTIONS_SQL}`).all())
    expect(plan).not.toMatch(/SCAN push_subscriptions/)
  })
})
