#!/usr/bin/env node
/**
 * Full-stack local dev: wrangler pages dev proxying to Vite, over a D1 database kept in `.wrangler/state` on this
 * machine, where the app's own sign-in decides who is asking and a test person can sign in (docs/SIGN-IN.md).
 *
 * The database id in config/dev.json only names that local file. Nothing here opens a database on Cloudflare: `wrangler
 * pages dev` has no remote mode, every other command carries `--local`, and none is given the shell's Cloudflare token.
 *
 * Usage: npm run dev:local
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { assess, isMissingTable, stemOf } from './migrate.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'local'

/**
 * What makes `localhost` a host of the app's own sign-in, with the test sign-in on. `127.0.0.1` is left out, so the
 * same server answers there as the old address does, by the Access header set by hand.
 */
export const LOCAL_VARIABLES = { SESSION_HOSTS: 'localhost', AUTH_DEV_SIGN_IN: '1' }

/**
 * @param {string} databaseId
 * @returns {string[]}
 */
export function serveArgs(databaseId) {
  const bindings = Object.entries(LOCAL_VARIABLES).flatMap(([name, value]) => ['--binding', `${name}=${value}`])
  return ['wrangler', 'pages', 'dev', '--d1', `DB=${databaseId}`, ...bindings, '--', 'npm', 'run', 'dev']
}

/**
 * The environment without anything that could act on a Cloudflare account.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function withoutCloudflare(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(CLOUDFLARE|CF)_/.test(name)))
}

/**
 * Applies the migrations the local database lacks, all in one command, and records each. A new one has none.
 * @param {{
 *   databaseId: string,
 *   folder: string,
 *   migrations: string,
 *   run: (args: string[]) => string,
 *   log: (line: string) => void,
 * }} options `folder` is where wrangler keeps its local state; `run` runs `npx` with these arguments
 */
export function migrateLocal({ databaseId, folder, migrations, run, log }) {
  const config = join(folder, 'dev-local.toml')
  const pendingSql = join(folder, 'dev-local.sql')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    config,
    `name = "${NAME}"\ncompatibility_date = "2026-01-01"\n\n[[d1_databases]]\nbinding = "DB"\n` +
      `database_name = "${NAME}"\ndatabase_id = ${JSON.stringify(databaseId)}\n`,
  )
  const execute = (...args) =>
    run([
      'wrangler',
      'd1',
      'execute',
      NAME,
      '--local',
      '--persist-to',
      join(folder, 'state'),
      '--config',
      config,
      ...args,
    ])
  const read = (sql) => {
    try {
      return JSON.parse(execute('--json', '--command', sql))[0]?.results ?? []
    } catch (error) {
      if (isMissingTable(error)) return null
      throw error
    }
  }

  const applied = read('SELECT name FROM _migrations') ?? []
  const { state, pending } = assess({
    database: 'The local database',
    files: readdirSync(migrations),
    applied: applied.map((row) => row.name),
    hasApplicationTables: () => read('SELECT 1 FROM transactions LIMIT 1') !== null,
  })
  if (state === 'untrusted') {
    throw new Error(
      `The local database is part-way through its migrations. It holds nothing but local test data: delete ` +
        `${join(folder, 'state', 'v3', 'd1')} and run this again.`,
    )
  }
  if (pending.length === 0) return
  log(`Applying ${pending.length} migration(s) to the local database`)
  const recorded = pending.map((file) => `INSERT OR IGNORE INTO _migrations (name) VALUES ('${stemOf(file)}');`)
  writeFileSync(
    pendingSql,
    [...pending.map((file) => readFileSync(join(migrations, file), 'utf8')), ...recorded].join('\n'),
  )
  execute('--file', pendingSql)
}

function main() {
  let devConfig
  try {
    devConfig = JSON.parse(readFileSync(join(ROOT, 'config/dev.json'), 'utf8'))
  } catch {
    console.error('config/dev.json not found. Run setup first.')
    process.exit(1)
  }
  const { d1DatabaseId } = devConfig
  const env = withoutCloudflare(process.env)
  migrateLocal({
    databaseId: d1DatabaseId,
    folder: join(ROOT, '.wrangler'),
    migrations: join(ROOT, 'migrations'),
    run: (args) => execFileSync('npx', args, { cwd: ROOT, env, encoding: 'utf8', stdio: 'pipe' }),
    log: console.log,
  })
  console.log('Starting the stack over a local database. Open http://localhost:8788')
  execFileSync('npx', serveArgs(d1DatabaseId), { cwd: ROOT, env, stdio: 'inherit' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
