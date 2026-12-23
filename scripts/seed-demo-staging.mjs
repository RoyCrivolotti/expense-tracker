#!/usr/bin/env node
/**
 * Seed staging D1 with synthetic demo data for the shared demo Google account.
 * Idempotent for the demo owner only — other staging users are untouched.
 *
 *   npm run seed:demo-staging
 *
 * The demo account's address is `demoEmail` in config/dev.json, or DEMO_EMAIL, which wins. Wrangler takes the Cloudflare
 * account from CLOUDFLARE_ACCOUNT_ID, or from its own sign-in when that is not set.
 *
 * Env:
 *   DEMO_EMAIL — the demo Google account, instead of config/dev.json's
 *   DEV_D1_NAME — default roy-expenses-dev
 */
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEV_CONFIG = join(ROOT, 'config/dev.json')

/** DEMO_EMAIL, else config/dev.json's `demoEmail`, else nothing. */
function demoEmail() {
  const configured = existsSync(DEV_CONFIG) ? JSON.parse(readFileSync(DEV_CONFIG, 'utf8')).demoEmail : undefined
  return String(process.env.DEMO_EMAIL ?? configured ?? '')
    .trim()
    .toLowerCase()
}

const DEMO_EMAIL = demoEmail()
const DEV_D1 = process.env.DEV_D1_NAME ?? 'roy-expenses-dev'
const SQL_PATH = join(ROOT, '.tmp/demo-staging-seed.sql')

function sqlEscape(value) {
  return value.replace(/'/g, "''")
}

function runRemote(
  sql,
  db = DEV_D1,
) {
  execSync(`npx wrangler d1 execute ${db} --remote --command ${JSON.stringify(sql)}`, {
    cwd: ROOT,
    stdio: 'inherit',
  })
}

function runRemoteFile(
  file,
  db = DEV_D1,
) {
  execSync(`npx wrangler d1 execute ${db} --remote --file=${file}`, {
    cwd: ROOT,
    stdio: 'inherit',
  })
}

function ensureAccess() {
  const safe = sqlEscape(DEMO_EMAIL)
  runRemote(`INSERT OR IGNORE INTO allowed_users (email, status, granted_by) VALUES ('${safe}', 'active', 'demo-seed')`)
  runRemote(
    `INSERT OR IGNORE INTO user_group_grants (email, group_id, granted_by) VALUES ('${safe}', 'expenses', 'demo-seed')`,
  )
  console.log(`allowlist + expenses grant: ${DEMO_EMAIL}`)
}

function generateSql() {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true })
  execSync(`node_modules/.bin/tsx scripts/gen-demo-seed-sql.ts ${SQL_PATH}`, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, EXPENSE_OWNER: DEMO_EMAIL },
  })
}

function main() {
  if (!/^[^@\s]+@[^@\s]+$/.test(DEMO_EMAIL)) {
    console.error('Set the demo Google account: demoEmail in config/dev.json, or DEMO_EMAIL. Nothing was written.')
    process.exit(2)
  }
  console.log(`Seeding ${DEV_D1} for demo owner ${DEMO_EMAIL}`)
  ensureAccess()
  generateSql()
  runRemoteFile(SQL_PATH)
  const preview = readFileSync(SQL_PATH, 'utf8').split('\n').length
  console.log(`Demo staging seed complete (${preview} SQL lines).`)
  console.log(`Sign in at https://stg-expenses.crivolotti.com with Google: ${DEMO_EMAIL}`)
}

main()
