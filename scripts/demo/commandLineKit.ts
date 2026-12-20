/** Test helper: a checkout with the configuration the two commands read, and a wrangler that says how it was made. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Surroundings } from './commandLine'
import type { Wrangler } from './wrangler'

export interface Checkout {
  owner: string
  /** The database of `config/dev.json`. */
  dev: { d1DatabaseId: string; d1DatabaseName: string }
  /** The id the repository binds to production. */
  productionId?: string
  env?: Record<string, string>
}

export function checkoutWith(
  { owner, dev, productionId = 'prod-id', env = {} }: Checkout,
  wrangler: Wrangler,
) {
  const root = mkdtempSync(join(tmpdir(), 'staging-command-'))
  mkdirSync(join(root, 'config'))
  mkdirSync(join(root, 'workers/backup-cron'), { recursive: true })
  writeFileSync(join(root, 'config/access.json'), JSON.stringify({ ownerEmail: owner }))
  writeFileSync(join(root, 'config/dev.json'), JSON.stringify(dev))
  writeFileSync(
    join(root, 'workers/backup-cron/wrangler.toml'),
    `[[d1_databases]]\ndatabase_name = "roy-expenses"\ndatabase_id = "${productionId}"\n`,
  )
  const lines: string[] = []
  const made: Array<{ local: boolean; secret: string }> = []
  const around: Surroundings = {
    root,
    env,
    log: (line) => lines.push(line),
    wrangler: (options) => {
      made.push(options)
      return wrangler
    },
  }
  return { root, lines, made, around }
}
