/**
 * Replace the staging database's data with the operator's own ledger from production, and nobody else's
 * (docs/OPS.md, "Copying your own ledger to staging").
 *
 *   npm run seed:dev                        # reads only: says what would be copied and what staging holds
 *   npm run seed:dev -- --replace-all-data  # takes a restore point of staging, then replaces
 *
 * The person is `ownerEmail` in `config/access.json`, and there is no option to name another. The target is the database
 * `config/dev.json` names.
 *
 * Between two local D1s instead (nothing reaches Cloudflare):
 *   npm run seed:dev -- --from <name> --database <name> --local <persist dir> --config <wrangler.toml> [--replace-all-data]
 */
import { seedCommand } from './seedDev/command'

seedCommand(process.argv.slice(2))
