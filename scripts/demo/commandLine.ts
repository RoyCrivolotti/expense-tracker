/**
 * From what somebody types to the options of a run, for the two commands that replace staging's data. All of it is here
 * and not in the scripts npm starts, so a test can run a command whole, with its configuration and its wrangler.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { productionDatabaseIds, type DevConfig } from '#scripts/scaling/guard.ts'
import { ROOT, migrationNames, parseArgs, readOwner, stringArg, todayUtc } from './cli'
import { peopleToKeep } from './forgetPeople'
import { RESET_ARGS, runReset, type ResetOptions, type ResetResult } from './reset'
import { wranglerRunner } from './wrangler'

export interface Surroundings {
  /** Where `config/` and the repository's own wrangler files are. */
  root: string
  env: NodeJS.ProcessEnv
  wrangler: typeof wranglerRunner
  log: (line: string) => void
}

export const surroundings = (given: Partial<Surroundings>): Surroundings => ({
  root: ROOT,
  env: process.env,
  wrangler: wranglerRunner,
  log: (line) => process.stdout.write(`${line}\n`),
  ...given,
})

/** What both commands take from their arguments and the configuration: the target, and whether to write. */
export function targetOptions(
  args: Map<string, string | true>,
  { root, log }: Surroundings,
): Omit<ResetOptions, 'owner'> {
  const persistTo = stringArg(args, 'local')
  const config = stringArg(args, 'config')
  const named = stringArg(args, 'database')
  const shared = {
    today: stringArg(args, 'today') ?? todayUtc(),
    replace: args.get('replace-all-data') === true,
    migrations: migrationNames(),
    productionIds: productionDatabaseIds(readFileSync(join(root, 'workers/backup-cron/wrangler.toml'), 'utf8')),
    log,
  }
  if (persistTo !== undefined) {
    if (!named || !config) throw new Error('A local run needs --database and --config as well as --local')
    return { ...shared, database: named, local: { persistTo, config } }
  }
  const dev = JSON.parse(readFileSync(join(root, 'config/dev.json'), 'utf8')) as DevConfig
  return { ...shared, database: named ?? dev.d1DatabaseName, dev }
}

/** `npm run reset:staging-demo`. */
export function resetCommand(
  argv: readonly string[],
  given: Partial<Surroundings> = {},
): ResetResult {
  const around = surroundings(given)
  const { root, env, wrangler } = around
  const args = parseArgs(argv, RESET_ARGS)
  const owner = readOwner(env, root)
  const options = targetOptions(args, around)
  const except = stringArg(args, 'forget-everyone-except')
  return runReset(wrangler({ local: options.local !== undefined, secret: owner }), {
    ...options,
    owner,
    keepOnly: except === undefined ? undefined : peopleToKeep(except, owner),
    // Gitignored, and not written at all when the point is to be rid of addresses: each key starts with one.
    saveReceiptKeys:
      except !== undefined
        ? undefined
        : (keys) => {
            const path = join(root, '.tmp/staging-receipt-keys.txt')
            mkdirSync(join(root, '.tmp'), { recursive: true })
            writeFileSync(path, keys.map((k) => `${k}\n`).join(''))
            return path
          },
  })
}
