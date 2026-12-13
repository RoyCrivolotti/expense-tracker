/**
 * Turn a backup into the SQL that restores it. Reads files and writes text; it never connects to a database or
 * a bucket, so what it prints can be read before anything applies it.
 *
 *   # 1. Download the backup from the bucket (the key is  <owner>/<YYYY-MM-DD>/  for a chunked backup, or
 *   #    <owner>/<YYYY-MM-DD>.json  for a single-file snapshot):
 *   npx wrangler r2 object get <bucket>/<owner>/<date>/manifest.json --file backup/<owner>/<date>/manifest.json
 *   #    ...and each part the manifest lists, to the same path under backup/.
 *   # 2. Generate the SQL:
 *   npm run restore:backup -- --dir backup --owner <owner> --date <YYYY-MM-DD> --out restore.sql
 *   # 3. Apply it to an EMPTY database that has every migration (a new D1 database, or a local one), never to the
 *   #    live one:  npx wrangler d1 execute <new-database> --remote --file=restore.sql
 *
 * Add `--as u<number>` to restore the rows under a new person's number, with new numbers for categories and accounts. `--owner _system` turns the export of the sign-in tables
 * (`_system/<date>/tables.json` and `manifest.json`) into SQL. See docs/BACKUPS.md, "Restoring".
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SYSTEM_OWNER } from '../functions/_shared/backupKeys'
import { readBackup, readSystemBackup } from '../functions/_shared/backupRestore'
import { restoreScript } from '../functions/_shared/restoreSql'
import { systemRestoreScript } from '../functions/_shared/systemRestoreSql'

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : undefined
}

function required(name: string): string {
  const value = option(name)
  if (!value) throw new Error(`Give --${name}. See the top of scripts/restore-backup.ts.`)
  return value
}

const dir = required('dir')
const owner = required('owner')
const date = required('date')
const as = option('as')
if (as === undefined && process.argv.includes('--as')) throw new Error('Give --as u<number>, or leave it out')
const target = as ?? owner
const out = option('out')

const reader = {
  get: (key: string): Promise<string | null> => {
    try {
      return Promise.resolve(readFileSync(join(dir, key), 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return Promise.resolve(null)
      throw error
    }
  },
}

async function build(): Promise<{ script: string; said: string }> {
  const generatedAt = new Date().toISOString()
  if (owner === SYSTEM_OWNER) {
    if (as !== undefined) throw new Error('--as does not apply to the export of the sign-in tables')
    const script = systemRestoreScript(await readSystemBackup(reader, date), generatedAt)
    return { script, said: `the export of the sign-in tables of ${date}` }
  }
  const backup = await readBackup(reader, owner, date)
  const script = restoreScript(target, backup.tables, generatedAt, { renumber: as !== undefined })
  return { script, said: `${target} from the ${backup.kind} backup of ${owner} on ${date}` }
}

const { script, said } = await build()
const rows = script.split('\n').filter((line) => line.startsWith('INSERT')).length
if (out) writeFileSync(out, script)
else process.stdout.write(script)
console.error(`${rows} inserts for ${said}`)
