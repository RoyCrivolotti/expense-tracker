/**
 * Write the made-up demo ledger as SQL: statements that empty every data table and refill it, for a database at the
 * current schema. It writes nothing to any database; `npm run reset:staging-demo` is the safe way to apply it.
 *
 *   DEMO_OWNER=you@example.com npm run demo:sql -- [--today YYYY-MM-DD] [--out .tmp/demo-ledger.sql]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT, parseArgs, readOwner, stringArg, todayUtc } from './demo/cli'
import { buildDemoLedger } from './demo/ledger'
import { EMPTIED_TABLES, deleteStatements, rowCounts, seedStatements } from './demo/sql'

const args = parseArgs(process.argv.slice(2), { values: ['today', 'out'], flags: [] })
const today = stringArg(args, 'today') ?? todayUtc()
const out = stringArg(args, 'out') ?? join(ROOT, '.tmp/demo-ledger.sql')
const ledger = buildDemoLedger({ owner: readOwner(process.env), today })
const statements = [...deleteStatements(EMPTIED_TABLES), ...seedStatements(ledger)]

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, statements.map((s) => `${s};`).join('\n') + '\n')
process.stdout.write(`Wrote ${statements.length} statements to ${out} for ${today}\n`)
for (const [table, n] of Object.entries(rowCounts(ledger))) process.stdout.write(`  ${table.padEnd(26)} ${n}\n`)
