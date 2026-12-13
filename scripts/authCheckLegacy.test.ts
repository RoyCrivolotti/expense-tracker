// @vitest-environment node
// The read-only count an operator runs before sign-in is switched on, against databases built from the real
// migrations. Every address is invented.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { applyMigration, migratedDatabase } from '#src/testing/sqliteD1.ts'
import { LEGACY_QUERY, OWNERS_QUERY, checkLegacy, report } from './auth-check-legacy.mjs'

const ADDRESSES = ['ana@example.com', 'bo@example.com', 'late@example.com', 'tx@example.com']

/**
 * A database at 0048 with two owners, migrated, then two owners who arrived afterwards: one let in at the old address,
 * and one with nothing but a transaction.
 */
function seeded(): DatabaseSync {
  const db = migratedDatabase('0048')
  db.exec('DELETE FROM settings')
  db.prepare("INSERT INTO allowed_users (email, status) VALUES (?, 'active')").run(ADDRESSES[0])
  db.prepare("INSERT INTO categories (id, name, owner) VALUES (1, 'Groceries', ?)").run(ADDRESSES[1])
  db.prepare(
    "INSERT INTO accounts (id, name, kind, settlement, owner) VALUES (1, 'Current', 'debit', 'immediate', ?)",
  ).run(ADDRESSES[1])
  applyMigration(db, '0049_users_and_sessions.sql')
  db.prepare("INSERT INTO allowed_users (email, status) VALUES (?, 'active')").run(ADDRESSES[2])
  db.prepare(
    "INSERT INTO transactions (date, budget_month, account_id, category_id, type, amount_cents, owner) VALUES ('2026-11-03', '2026-11', 1, 1, 'expense', 500, ?)",
  ).run(ADDRESSES[3])
  return db
}

/** The lines for a healthy database, with the counts that differ given. */
function lines(counts: Partial<Record<'unrowed' | 'emptied' | 'lookalike' | 'notAddress', number>> = {}): string[] {
  return [
    'carried-over rows: 2',
    '  free: 2',
    '  started when seeded: 2',
    `  whose owner has no data and is not on the allow-list: ${counts.emptied ?? 0}`,
    `owners at the old address with no row: ${counts.unrowed ?? 2}`,
    `owners that differ from another only by case or spaces: ${counts.lookalike ?? 0}`,
    `owners that are not an address: ${counts.notAddress ?? 0}`,
  ]
}

let dir: string | null = null
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = null
})

function onDisk(db: DatabaseSync): string {
  dir = mkdtempSync(join(tmpdir(), 'check-legacy-'))
  const file = join(dir, 'copy.sqlite')
  db.exec(`VACUUM INTO '${file}'`)
  return file
}

function printed(result: { out: string[]; err: string[] }): string {
  return [...result.out, ...result.err].join('\n')
}

describe('auth:check-legacy', () => {
  it('counts carried-over rows, how many are free and started, and owners with no row', async () => {
    // The owner let in afterwards and the owner with only a transaction are the two with no row.
    const result = await checkLegacy(['--sqlite', onDisk(seeded())])
    expect(result.code).toBe(0)
    expect(result.out).toEqual(lines())
  })

  it('counts a carried-over row whose owner was removed at the old address and whose row was left', async () => {
    const db = seeded()
    db.exec("UPDATE allowed_users SET status = 'revoked' WHERE email = 'ana@example.com'")
    expect((await checkLegacy(['--sqlite', onDisk(db)])).out).toEqual(lines({ emptied: 1 }))
  })

  it('counts owners the seed would take for two people, because they differ only by case or spaces', async () => {
    const db = seeded()
    db.prepare("INSERT INTO settings (owner) VALUES ('Bo@Example.com')").run()
    db.prepare("INSERT INTO allowed_users (email, status) VALUES (' bo@example.com', 'active')").run()
    db.prepare("INSERT INTO settings (owner) VALUES ('ana@example.com ')").run()
    const result = await checkLegacy(['--sqlite', onDisk(db)])
    expect(result.out).toEqual(lines({ lookalike: 5, unrowed: 5 }))
    expect(printed(result)).not.toMatch(/@/)
  })

  it('counts owners that are not an address, such as one that reads as a number', async () => {
    const db = seeded()
    db.prepare("INSERT INTO settings (owner) VALUES ('u1')").run()
    db.prepare("INSERT INTO settings (owner) VALUES ('   ')").run()
    const result = await checkLegacy(['--sqlite', onDisk(db)])
    expect(result.out).toEqual(lines({ notAddress: 2, unrowed: 4 }))
  })

  it('shows a carried-over row that is not free or was seeded without its start', async () => {
    const db = seeded()
    db.exec('UPDATE users SET free_reason = NULL, welcomed_at = NULL WHERE id = 1')
    const result = await checkLegacy(['--sqlite', onDisk(db)])
    expect(result.out.slice(0, 3)).toEqual(['carried-over rows: 2', '  free: 1', '  started when seeded: 1'])
  })

  it('prints counts and no address', async () => {
    const text = printed(await checkLegacy(['--sqlite', onDisk(seeded())]))
    expect(text).not.toMatch(/@/)
    for (const address of ADDRESSES) expect(text).not.toContain(address)
  })

  it('asks a remote database one read and nothing else', async () => {
    const calls: string[][] = []
    const exec = ((
      _cmd: string,
      args: string[],
    ) => {
      calls.push(args)
      const row = { carried: 1, free: 1, started: 1, emptied: 0, unrowed: 0, lookalike: 0, notAddress: 0 }
      return `wrangler banner\n${JSON.stringify([{ results: [row] }])}`
    }) as never
    const result = await checkLegacy(['prod-db'], { exec })
    expect(result.out[0]).toBe('carried-over rows: 1')
    expect(calls).toEqual([['wrangler', 'd1', 'execute', 'prod-db', '--remote', '--json', '--command', LEGACY_QUERY]])
    expect(LEGACY_QUERY).toMatch(/^SELECT\b/)
    expect(LEGACY_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i)
  })

  it('opens a local copy read-only', async () => {
    const file = onDisk(seeded())
    await checkLegacy(['--sqlite', file])
    const db = new DatabaseSync(file)
    expect(db.prepare('SELECT count(*) AS n FROM users').get()).toEqual({ n: 2 })
    db.close()
  })

  it('says why when it cannot read, and names no address', async () => {
    const exec = (() => {
      throw Object.assign(new Error('failed'), { stderr: 'Couldn’t find a D1 DB with the name or binding' })
    }) as never
    const result = await checkLegacy(['nope'], { exec })
    expect(result.code).toBe(2)
    expect(result.err[0]).toContain('Could not read nope')
    expect(await checkLegacy([])).toMatchObject({ code: 2 })
    expect(await checkLegacy(['--sqlite'])).toMatchObject({ code: 2 })
  })

  it('counts, before migration 0049 is applied, the owners the seed would read', async () => {
    // So the two counts that call for a decision can be read before the migration is approved for a database.
    const db = migratedDatabase('0048')
    db.exec('DELETE FROM settings')
    db.prepare("INSERT INTO allowed_users (email, status) VALUES ('ana@example.com', 'active')").run()
    db.prepare("INSERT INTO categories (name, owner) VALUES ('Groceries', 'Ana@example.com')").run()
    db.prepare("INSERT INTO settings (owner) VALUES ('u1')").run()
    const result = await checkLegacy(['--sqlite', onDisk(db)])
    expect(result.code).toBe(0)
    expect(result.out).toEqual([
      'migration 0049 is not applied: no people yet',
      'owners the seed would give a row: 3',
      'owners that differ from another only by case or spaces: 2',
      'owners that are not an address: 1',
    ])
    expect(printed(result)).not.toMatch(/@/)
  })

  it('reads a remote database before migration 0049 with a second read of the owners alone', async () => {
    const calls: string[][] = []
    const exec = ((
      _cmd: string,
      args: string[],
    ) => {
      calls.push(args)
      if (calls.length === 1) {
        throw Object.assign(new Error('failed'), { stdout: '{"error":{"text":"no such table: users: SQLITE_ERROR"}}' })
      }
      return JSON.stringify([{ results: [{ owners: 4, lookalike: 0, notAddress: 0 }] }])
    }) as never
    const result = await checkLegacy(['prod-db'], { exec })
    expect(result.code).toBe(0)
    expect(result.out[1]).toBe('owners the seed would give a row: 4')
    expect(calls.map((args) => args.at(-1))).toEqual([LEGACY_QUERY, OWNERS_QUERY])
    expect(OWNERS_QUERY).toMatch(/^SELECT\b/)
    expect(OWNERS_QUERY).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i)
  })

  it('says so when even the owners cannot be read', async () => {
    const result = await checkLegacy(['--sqlite', onDisk(new DatabaseSync(':memory:'))])
    expect(result.code).toBe(2)
    expect(printed(result)).toContain('no such table')
  })

  it('turns a row of counts into lines', () => {
    expect(report({ carried: 0, free: 0, started: 0, emptied: 0, unrowed: 3, lookalike: 0, notAddress: 0 })).toEqual([
      'carried-over rows: 0',
      '  free: 0',
      '  started when seeded: 0',
      '  whose owner has no data and is not on the allow-list: 0',
      'owners at the old address with no row: 3',
      'owners that differ from another only by case or spaces: 0',
      'owners that are not an address: 0',
    ])
  })

  it('prints no address even if a count came back as one', () => {
    // A changed query that returned an owner instead of a count must still print nothing but numbers.
    const address = ADDRESSES[0]
    const counts = { carried: address, free: address, started: address, emptied: address }
    const out = report({ ...counts, unrowed: address, lookalike: address, notAddress: address } as never)
    expect(out.join('\n')).not.toMatch(/@/)
  })
})
