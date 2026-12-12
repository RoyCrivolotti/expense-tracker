// @vitest-environment node
// The read-only count an operator runs before sign-in is switched on, against databases built from the real
// migrations. Every address is invented.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { applyMigration, migratedDatabase } from '#src/testing/sqliteD1.ts'
import { LEGACY_QUERY, checkLegacy, report } from './auth-check-legacy.mjs'

const ADDRESSES = ['ana@example.com', 'bo@example.com', 'late@example.com']

/** A database at 0048 with two owners, migrated, then one person let in at the old address afterwards. */
function seeded(): DatabaseSync {
  const db = migratedDatabase('0048')
  db.exec('DELETE FROM settings')
  db.prepare("INSERT INTO allowed_users (email, status) VALUES (?, 'active')").run(ADDRESSES[0])
  db.prepare("INSERT INTO categories (name, owner) VALUES ('Groceries', ?)").run(ADDRESSES[1])
  applyMigration(db, '0049_users_and_sessions.sql')
  db.prepare("INSERT INTO allowed_users (email, status) VALUES (?, 'active')").run(ADDRESSES[2])
  return db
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
    const result = await checkLegacy(['--sqlite', onDisk(seeded())])
    expect(result.code).toBe(0)
    expect(result.out).toEqual([
      'carried-over rows: 2',
      '  free: 2',
      '  started when seeded: 2',
      'owners at the old address with no row: 1',
    ])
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
      const row = { carried: 1, free: 1, started: 1, unrowed: 0 }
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

  it('reads a database that predates the tables as not migrated', async () => {
    const result = await checkLegacy(['--sqlite', onDisk(migratedDatabase('0048'))])
    expect(result.code).toBe(2)
    expect(printed(result)).toContain('0049')
  })

  it('turns a row of counts into lines', () => {
    expect(report({ carried: 0, free: 0, started: 0, unrowed: 3 })).toEqual([
      'carried-over rows: 0',
      '  free: 0',
      '  started when seeded: 0',
      'owners at the old address with no row: 3',
    ])
  })
})
