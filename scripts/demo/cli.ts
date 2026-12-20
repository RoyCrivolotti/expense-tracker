/** What the two demo commands share: reading their arguments and their config. */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const ROOT = join(import.meta.dirname, '..', '..')

export interface ArgSpec {
  /** Names that take a value: `--name value`. */
  values: readonly string[]
  /** Names that take none: `--name`. */
  flags: readonly string[]
}

/** `--name value` and bare `--flag` arguments. A name not in `spec`, or used the other way, is refused. */
export function parseArgs(
  argv: readonly string[],
  spec: ArgSpec,
): Map<string, string | true> {
  const args = new Map<string, string | true>()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? ''
    const name = arg.slice(2)
    const next = argv[i + 1]
    const hasValue = next !== undefined && !next.startsWith('--')
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument "${arg}"`)
    if (spec.flags.includes(name)) {
      if (hasValue) throw new Error(`--${name} takes no value, but was given "${next}"`)
      args.set(name, true)
    } else if (spec.values.includes(name)) {
      if (!hasValue) throw new Error(`--${name} needs a value`)
      args.set(name, next)
      i += 1
    } else {
      const known = [...spec.values, ...spec.flags].map((n) => `--${n}`).join(', ')
      throw new Error(`Unknown option "${arg}". Known: ${known}`)
    }
  }
  return args
}

export function stringArg(
  args: Map<string, string | true>,
  name: string,
): string | undefined {
  const value = args.get(name)
  if (value === true) throw new Error(`--${name} needs a value`)
  return value
}

/** Today in UTC, as the server's own clock reads it. */
export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/**
 * The owner whose ledger the demo becomes: `DEMO_OWNER` if set, else `ownerEmail` from the gitignored
 * `config/access.json`. Lower case, as Cloudflare Access sends it.
 */
export function readOwner(
  env: NodeJS.ProcessEnv,
  root = ROOT,
): string {
  const fromEnv = env.DEMO_OWNER?.trim()
  if (fromEnv) return fromEnv.toLowerCase()
  if (!existsSync(join(root, 'config/access.json')))
    throw new Error('Set DEMO_OWNER, or copy config/access.example.json to config/access.json')
  return configuredOwner(root)
}

/** The operator: `ownerEmail` from the gitignored `config/access.json`, whatever the environment says. */
export function configuredOwner(root = ROOT): string {
  const path = join(root, 'config/access.json')
  if (!existsSync(path)) throw new Error('Copy config/access.example.json to config/access.json')
  const owner = (JSON.parse(readFileSync(path, 'utf8')) as { ownerEmail?: string }).ownerEmail?.trim()
  if (!owner || !owner.includes('@')) throw new Error('config/access.json has no ownerEmail')
  return owner.toLowerCase()
}

/** Migration names as `_migrations` records them: the file name without `.sql`. */
export function migrationNames(root = ROOT): string[] {
  return readdirSync(join(root, 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => f.replace(/\.sql$/, ''))
}
