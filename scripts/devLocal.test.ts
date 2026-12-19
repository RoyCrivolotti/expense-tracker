// @vitest-environment node
// scripts/dev-local.mjs: what it starts, and that nothing it runs can reach a database on Cloudflare. Wrangler is a
// stand-in over SQLite here; the real one is run by hand.
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_VARIABLES, migrateLocal, serveArgs, withoutCloudflare } from './dev-local.mjs'

const MIGRATIONS = join(import.meta.dirname, '../migrations')
const ID = 'the-id-in-config-dev-json'
let folder: string
let db: DatabaseSync
let ran: string[][]
let logged: string[]

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dev-local-'))
  db = new DatabaseSync(':memory:')
  ran = []
  logged = []
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** `wrangler d1 execute`, over the test's database: its JSON for a command, its error for a missing table. */
function wrangler(args: string[]): string {
  ran.push(args)
  const value = (flag: string) => args[args.indexOf(flag) + 1]
  if (args.includes('--file')) {
    db.exec(readFileSync(value('--file'), 'utf8'))
    return ''
  }
  try {
    return JSON.stringify([{ results: db.prepare(value('--command')).all(), success: true }])
  } catch (error) {
    throw Object.assign(new Error('wrangler failed'), { stdout: JSON.stringify({ error: String(error) }) })
  }
}

const migrate = (migrations = MIGRATIONS) =>
  migrateLocal({ databaseId: ID, folder, migrations, run: wrangler, log: (line: string) => logged.push(line) })
const recorded = () =>
  db
    .prepare('SELECT name FROM _migrations ORDER BY name')
    .all()
    .map((row) => `${String(row.name)}.sql`)

describe('what npm run dev:local serves', () => {
  it('is localhost as a host of the app’s own sign-in, with the test sign-in on, over the local database', () => {
    const args = serveArgs(ID)

    expect(LOCAL_VARIABLES).toEqual({ SESSION_HOSTS: 'localhost', AUTH_DEV_SIGN_IN: '1' })
    expect(args.slice(0, 3)).toEqual(['wrangler', 'pages', 'dev'])
    expect(args).toContain('SESSION_HOSTS=localhost')
    expect(args).toContain('AUTH_DEV_SIGN_IN=1')
    expect(args).toContain(`DB=${ID}`)
    expect(args.slice(-4)).toEqual(['--', 'npm', 'run', 'dev'])
    expect(args).not.toContain('--remote')
  })

  it('gets no Cloudflare token or account', () => {
    const env = { PATH: '/bin', CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'x', CF_API_TOKEN: 'x', CFG: 'kept' }

    expect(withoutCloudflare(env)).toEqual({ PATH: '/bin', CFG: 'kept' })
  })
})

describe('the local database', () => {
  it('gets every migration the first time, each recorded, and nothing the second', () => {
    migrate()
    const files = readdirSync(MIGRATIONS)
      .filter((file) => file.endsWith('.sql'))
      .sort()
    expect(recorded()).toEqual(files)
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 })
    expect(logged).toEqual([`Applying ${files.length} migration(s) to the local database`])

    ran = []
    migrate()
    expect(ran.filter((args) => args.includes('--file'))).toEqual([])
  })

  it('gets only what it lacks when a migration has been added since, and keeps its rows', () => {
    const files = readdirSync(MIGRATIONS)
      .filter((file) => file.endsWith('.sql'))
      .sort()
    const newest = files.at(-1) as string
    const earlier = join(folder, 'earlier')
    cpSync(MIGRATIONS, earlier, { recursive: true, filter: (path) => !path.endsWith(newest) })
    migrate(earlier)
    db.exec("INSERT INTO users (email, created_at) VALUES ('kept@example.com', '2027-01-01')")
    migrate()

    const sql = readFileSync(join(folder, 'dev-local.sql'), 'utf8')
    expect(sql).toContain(readFileSync(join(MIGRATIONS, newest), 'utf8'))
    expect(sql).not.toContain('CREATE TABLE IF NOT EXISTS sessions')
    expect(recorded()).toEqual(files)
    expect(db.prepare("SELECT count(*) AS n FROM users WHERE email = 'kept@example.com'").get()).toEqual({ n: 1 })
  })

  it('is never asked for anywhere but on this machine', () => {
    migrate()

    expect(ran.length).toBeGreaterThan(1)
    for (const args of ran) {
      expect(args).toContain('--local')
      expect(args).not.toContain('--remote')
      expect(args[args.indexOf('--persist-to') + 1]).toBe(join(folder, 'state'))
    }
    expect(readFileSync(join(folder, 'dev-local.toml'), 'utf8')).toContain(`database_id = "${ID}"`)
  })

  it('left half-migrated is not touched, and the message says how to start again', () => {
    db.exec('CREATE TABLE transactions (id TEXT)')

    expect(() => migrate()).toThrow(/part-way.*delete .*state/s)
    expect(ran.filter((args) => args.includes('--file'))).toEqual([])
  })

  it('that cannot be read stops the start, rather than being taken for a new one', () => {
    const broken = () => {
      throw Object.assign(new Error('wrangler failed'), { stdout: 'database is locked' })
    }
    expect(() => migrateLocal({ databaseId: ID, folder, migrations: MIGRATIONS, run: broken, log: () => {} })).toThrow(
      'wrangler failed',
    )
  })
})
