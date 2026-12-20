/** Running the repository's wrangler for the reset, without letting the owner's email reach the terminal. */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { ROOT } from './cli'

/** One `wrangler d1 ...` call: the arguments after `wrangler`, stdout back. */
export type Wrangler = (args: string[]) => string

/**
 * Runs the repository's wrangler. A local run gets no Cloudflare credentials at all, so it cannot reach an account
 * by mistake. Wrangler's own log file is off: it would keep the rows read and the statements sent on this computer for
 * a month. Anything wrangler prints on failure is passed on with `secret` replaced, since a failed insert can
 * quote its statement.
 */
export function wranglerRunner(options: { local: boolean; secret: string }): Wrangler {
  const env: NodeJS.ProcessEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_WRITE_LOGS: 'false' }
  if (options.local) for (const key of Object.keys(env)) if (/^(CLOUDFLARE_|CF_)/.test(key)) delete env[key]
  const hide = (text: string): string => text.split(options.secret).join('<owner>')
  return (args) => {
    const run = spawnSync(join(ROOT, 'node_modules/.bin/wrangler'), args, {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (run.status === 0) return run.stdout
    // Not the spawn error itself: its message quotes the whole command line, statements and all.
    const said = hide(`${run.stderr ?? ''}\n${run.stdout ?? ''}`).trim() || String(run.error?.message ?? 'no output')
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed (exit ${run.status ?? 'none'}):\n${said}`)
  }
}
