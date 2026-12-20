#!/usr/bin/env node
/**
 * Before a deploy: refuses a build whose public pages still have a mark (docs/PUBLIC-PAGES.md) when the project has a
 * host of the app's own sign-in, which anybody can open. Pages gives a new value of `SESSION_HOSTS` to the next deploy
 * and to none before it, so a host cannot come on without passing here. Only reads.
 *
 *   node scripts/check-public-pages.mjs <build directory> <pages-project>
 *
 * `npm run verify` does not run it: nothing in the repository says which hosts are on. With no mark left, Cloudflare is
 * not asked. The log is public, so it names no host. Needs the token the deploy needs.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ACCOUNT_ID } from './access-api.mjs'
import { resolveCloudflareToken } from './cloudflare-auth.mjs'
import { readSessionHosts } from './probe-session-hosts.mjs'
import { PUBLIC_PAGES, isItsOwnPage, openMarks } from './publicPageMarks.mjs'

/**
 * @param {string[]} argv
 * @param {Parameters<typeof readSessionHosts>[1]} [given]
 * @returns {Promise<number>} the exit code
 */
export async function main(
  [dist, project],
  given = {},
) {
  const { log = console.log } = given
  const fail = (text) => {
    log(`::error::${text}`)
    return 1
  }
  if (!dist || !project) return fail('Usage: node scripts/check-public-pages.mjs <build directory> <pages-project>')
  const missing = PUBLIC_PAGES.filter(({ file }) => !existsSync(join(dist, file)))
  if (missing.length > 0) return fail(`The build has no ${missing.map(({ file }) => file).join(', ')}.`)
  const read = PUBLIC_PAGES.map((page) => ({ page, html: readFileSync(join(dist, page.file), 'utf8') }))
  const strange = read.filter(({ page, html }) => !isItsOwnPage(page, html))
  if (strange.length > 0) {
    return fail(`Without the heading of config/public-pages.json: ${strange.map(({ page }) => page.file).join(', ')}.`)
  }
  const problems = read.flatMap(({ page, html }) => (openMarks(html) ? [`${page.path} ${openMarks(html)}`] : []))
  if (problems.length === 0) {
    log('public pages OK: no mark is left on them')
    return 0
  }
  let hosts
  let unusable
  try {
    const env = { CLOUDFLARE_API_TOKEN: resolveCloudflareToken() ?? undefined, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID }
    ;({ hosts, unusable } = await readSessionHosts(project, { env, ...given }))
  } catch (error) {
    return fail(
      `${project}: its session hosts could not be read, so nothing was deployed. ${error instanceof Error ? error.message : ''}`,
    )
  }
  if (unusable > 0) {
    return fail(
      `${project}: ${unusable} of the entries in SESSION_HOSTS is not a public hostname. Nothing was deployed.`,
    )
  }
  if (hosts.length > 0) {
    return fail(
      `${project} has a host of the app's own sign-in, and ${problems.join('; ')}. Nothing was deployed. Settle them, or take the host out of SESSION_HOSTS: docs/PUBLIC-PAGES.md`,
    )
  }
  log(`public pages OK while ${project} has no session host: ${problems.join('; ')}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
