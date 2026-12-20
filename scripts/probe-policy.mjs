#!/usr/bin/env node
/**
 * After a deploy: ask a deployment for the app's page, and fail unless it comes with the Content-Security-Policy the app
 * expects, with the hash of the script in that very page. Usage: probe-policy.mjs <label> <base-url>
 *
 * Cloudflare Pages drops a line of `_headers` it does not accept and says nothing, and the app works the same without it,
 * so nothing else would show that the live site has no policy. Cloudflare can serve the version before this one for a
 * moment, so a wrong answer is asked for again, over about 30 seconds, and the last one counts.
 *
 * The Actions log of this repo is public: the address is not printed, nor what the deployment sent.
 */
import { pathToFileURL } from 'node:url'
import { problemsOfAnswer } from './contentPolicyGuard.mjs'

const TIMEOUT_MS = 20_000
/** Between one try and the next: 30 seconds in all. */
const WAITS_MS = [2_000, 4_000, 8_000, 16_000]

/** What is wrong with the answer for the page. */
async function ask(
  base,
  fetch,
) {
  try {
    const response = await fetch(new URL('/', base), { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (response.status !== 200) return [`it answered ${response.status}`]
    return problemsOfAnswer(response.headers.get('content-security-policy'), await response.text())
  } catch {
    return ['it did not answer']
  }
}

/**
 * @param {string[]} args a label, and the address of the deployment
 * @param {{ fetch?: typeof fetch, log?: (line: string) => void, wait?: (ms: number) => Promise<unknown> }} [given]
 * @returns {Promise<number>} the exit code
 */
export async function main(
  [label, base],
  { fetch = globalThis.fetch, log = console.log, wait = (ms) => new Promise((done) => setTimeout(done, ms)) } = {},
) {
  if (!label || !base) {
    log('::error::Usage: node scripts/probe-policy.mjs <label> <base-url>')
    return 1
  }
  let problems = await ask(base, fetch)
  for (const ms of WAITS_MS) {
    if (problems.length === 0) break
    await wait(ms)
    problems = await ask(base, fetch)
  }
  if (problems.length === 0) log(`${label}: the page comes with its Content-Security-Policy.`)
  else log(`::error::${label}, asked for the page's Content-Security-Policy: ${problems.join('; ')}.`)
  return problems.length === 0 ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
