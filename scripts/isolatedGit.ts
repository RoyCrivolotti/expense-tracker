import { execFileSync } from 'node:child_process'

/**
 * Environment for a test that runs git in a temporary repository. A parent git process (`git rebase -x`, a hook) exports
 * GIT_DIR and friends, and git obeys them over the folder it is run in, so without this a test's `git init` and
 * `git config` land on the outer repository (making it bare, or changing its author). The names come from git itself,
 * so a variable a later git adds is covered too. The test identity goes through GIT_AUTHOR_* / GIT_COMMITTER_* rather
 * than `git config`, so nothing is ever written to a config file.
 */
export function isolatedGitEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const redirecting = execFileSync('git', ['rev-parse', '--local-env-vars'], {
    encoding: 'utf8',
    env: { ...base, GIT_DIR: undefined },
    cwd: '/',
  })
    .split('\n')
    .filter(Boolean)
  const env = { ...base }
  for (const name of redirecting) delete env[name]
  // GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n pair with GIT_CONFIG_COUNT, which the list above removes.
  for (const name of Object.keys(env)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)) delete env[name]
  return {
    ...env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
  }
}

/** Runs git in `cwd` with the isolated environment. */
export function isolatedGit(
  cwd: string,
  ...args: string[]
): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: isolatedGitEnv() }).trim()
}
