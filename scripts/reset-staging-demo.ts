/**
 * Replace the staging database's data with the made-up demo ledger (docs/OPS.md, "Resetting staging to demo data").
 *
 *   npm run reset:staging-demo                        # reads only: checks the target and lists what it holds
 *   npm run reset:staging-demo -- --replace-all-data  # takes a restore point, then replaces
 *
 * The target is the database `config/dev.json` names; the owner is `ownerEmail` in `config/access.json` (or
 * `DEMO_OWNER`). `--today YYYY-MM-DD` places the ledger around another day.
 *
 * For a local D1 instead (nothing reaches Cloudflare):
 *   npm run reset:staging-demo -- --database <name> --local <persist dir> --config <wrangler.toml> [--replace-all-data]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { productionDatabaseIds, type DevConfig } from '#scripts/scaling/guard.ts'
import { ROOT, migrationNames, parseArgs, readOwner, stringArg, todayUtc } from './demo/cli'
import { wranglerRunner } from './demo/wrangler'
import { RESET_ARGS, runReset } from './demo/reset'

const args = parseArgs(process.argv.slice(2), RESET_ARGS)
const persistTo = stringArg(args, 'local')
const config = stringArg(args, 'config')
const owner = readOwner(process.env)
const productionIds = productionDatabaseIds(readFileSync(join(ROOT, 'workers/backup-cron/wrangler.toml'), 'utf8'))

let database = stringArg(args, 'database')
let dev: DevConfig | undefined
if (persistTo === undefined) {
  dev = JSON.parse(readFileSync(join(ROOT, 'config/dev.json'), 'utf8')) as DevConfig
  database ??= dev.d1DatabaseName
} else if (!database || !config) {
  throw new Error('A local reset needs --database and --config as well as --local')
}

runReset(wranglerRunner({ local: persistTo !== undefined, secret: owner }), {
  database: database,
  local: persistTo === undefined ? undefined : { persistTo, config: config! },
  owner,
  today: stringArg(args, 'today') ?? todayUtc(),
  replace: args.get('replace-all-data') === true,
  migrations: migrationNames(),
  dev,
  productionIds,
  log: (line) => process.stdout.write(`${line}\n`),
  // Gitignored: the keys hold owners' email addresses.
  saveReceiptKeys: (keys) => {
    const path = join(ROOT, '.tmp/staging-receipt-keys.txt')
    mkdirSync(join(ROOT, '.tmp'), { recursive: true })
    writeFileSync(path, keys.map((k) => `${k}\n`).join(''))
    return path
  },
})
