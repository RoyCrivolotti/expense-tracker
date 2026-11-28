/**
 * `npm run lint` with ESLint's cache, for `npm run verify` on a laptop: a second run with nothing
 * changed takes a couple of seconds instead of most of a minute.
 *
 * The cache re-checks a file only when that file changes, and some rules read types from other
 * files, so a change to a shared type can leave a stale pass for a file that uses it. CI never
 * uses the cache: under CI or GitHub Actions this runs the same command as `npm run lint`, and
 * ci.yml runs `npm run lint` itself. Clear it (`rm -rf node_modules/.cache/eslint`) after
 * changing a type or export other files use, or after switching branches; see docs/TESTING.md.
 */
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const CACHE_LOCATION = 'node_modules/.cache/eslint/'

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {string[]}
 */
export function lintArgs(env) {
  const args = ['.', '--max-warnings', '0']
  if (env.CI || env.GITHUB_ACTIONS) return args
  // `content`, not the default `metadata`: a checkout or rebase rewrites files' times without
  // changing them, which would make every file look changed.
  return [...args, '--cache', '--cache-strategy', 'content', '--cache-location', CACHE_LOCATION]
}

// Node runs the script from its real path, encoded as a URL, so compare with that: a raw string
// of the path never matches one with a space or one reached through a symlink, and the script
// would then do nothing and exit 0.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const result = spawnSync('eslint', lintArgs(process.env), { stdio: 'inherit' })
  process.exit(result.status ?? 1)
}
