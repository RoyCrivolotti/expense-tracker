/**
 * Replace the staging database's data with the made-up demo ledger (docs/OPS.md, "Resetting staging to demo data").
 *
 *   npm run reset:staging-demo                        # reads only: checks the target and lists what it holds
 *   npm run reset:staging-demo -- --replace-all-data  # takes a restore point, then replaces
 *
 * `--forget-everyone-except <address>,<address>` also removes every person but those and the owner from who may sign in.
 *
 * The target is the database `config/dev.json` names; the owner is `ownerEmail` in `config/access.json` (or
 * `DEMO_OWNER`). `--today YYYY-MM-DD` places the ledger around another day.
 *
 * For a local D1 instead (nothing reaches Cloudflare):
 *   npm run reset:staging-demo -- --database <name> --local <persist dir> --config <wrangler.toml> [--replace-all-data]
 */
import { resetCommand } from './demo/commandLine'

resetCommand(process.argv.slice(2))
