import { PRODUCTION_DATABASE } from '#scripts/scaling/guard.ts'
import { configuredOwner, parseArgs, stringArg } from '#scripts/demo/cli.ts'
import { surroundings, targetOptions, type Surroundings } from '#scripts/demo/commandLine.ts'
import type { ResetResult } from '#scripts/demo/reset.ts'
import { SEED_ARGS, runSeed } from './run'

/** `npm run seed:dev`. The person is the one of `config/access.json`: no argument or variable names another. */
export function seedCommand(
  argv: readonly string[],
  given: Partial<Surroundings> = {},
): ResetResult {
  const around = surroundings(given)
  const args = parseArgs(argv, SEED_ARGS)
  const owner = configuredOwner(around.root)
  const options = targetOptions(args, around)
  const from = stringArg(args, 'from')
  if (options.local && !from) throw new Error('A local copy needs --from as well')
  if (!options.local && from)
    throw new Error('--from is for two local databases; a remote copy always reads production')
  return runSeed(around.wrangler({ local: options.local !== undefined, secret: owner }), {
    ...options,
    owner,
    source: from ?? around.env.PROD_D1_NAME ?? PRODUCTION_DATABASE,
  })
}
