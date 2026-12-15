#!/usr/bin/env node
/**
 * After a deploy: ask every host of the app's own sign-in whether it refuses a made-up session, and whether the test
 * sign-in is a 404 there. Writes nothing.
 *
 *   node scripts/probe-session-hosts.mjs <pages-project>...
 *
 * The hosts are the project's own `SESSION_HOSTS`, read from its production settings, so this needs no list of them
 * here. A project without the setting has none, and passes. Each host gets two requests:
 *
 * - its status, with a session cookie made up on the spot, must be the 401 that says the session is not known
 *   (`WWW-Authenticate: Keel-Session`). A 401 without that header means another check answered;
 * - `POST /api/auth/dev` with an empty object must be a 404. Were the route there, that body is a 400 and signs in nobody.
 *
 * Cloudflare can serve the version before this one for a moment after a deploy, so a wrong answer is asked for again,
 * over about 30 seconds, and the last one counts. A success is the one answer that fails at once.
 *
 * The Actions log of this repo is public, so a host is named by its place in the setting, and nothing an answer held is
 * printed. Needs CLOUDFLARE_API_TOKEN with Pages read, and CLOUDFLARE_ACCOUNT_ID.
 */
import { pathToFileURL } from 'node:url'

const API = 'https://api.cloudflare.com/client/v4'
const TIMEOUT_MS = 20_000
/** Between one try and the next: 30 seconds in all. */
const WAITS_MS = [2_000, 4_000, 8_000, 16_000]
/** As the server reads an entry (`functions/_shared/auth/sessionHosts.ts`): anything else is ignored there. */
const BARE_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

/**
 * The session hosts a Pages project is deployed with, and how many entries of the setting are not hostnames.
 * @param {unknown} project the `result` of Cloudflare's answer for the project
 * @returns {{ hosts: string[], unusable: number }}
 */
export function sessionHostsOf(project) {
  const setting = /** @type {any} */ (project)?.deployment_configs?.production?.env_vars?.SESSION_HOSTS
  if (setting === undefined || setting === null) return { hosts: [], unusable: 0 }
  if (setting.type !== 'plain_text') throw new Error('SESSION_HOSTS is not a plain variable, so it cannot be read')
  const entries = String(setting.value ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '')
  const hosts = entries.filter((entry) => BARE_HOSTNAME.test(entry))
  return { hosts, unusable: entries.length - hosts.length }
}

/** A session cookie no server made, in the shape of one. */
function madeUpCookie() {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
  return `__Host-keel_session=${token}`
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   fetch?: typeof fetch,
 *   log?: (line: string) => void,
 *   wait?: (ms: number) => Promise<unknown>,
 * }} [deps]
 */
function withDefaults(deps = {}) {
  return {
    env: process.env,
    fetch: globalThis.fetch,
    log: console.log,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...deps,
  }
}

/** The answer to `url` once `isSettled` takes it, or else the last one; null is no answer at all. */
async function askUntil(
  isSettled,
  { fetch, wait },
  url,
  init,
) {
  for (let attempt = 0; ; attempt += 1) {
    let response = null
    try {
      response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      // Unreachable, or too slow: tried again below.
    }
    if (attempt === WAITS_MS.length || isSettled(response)) return response
    await wait(WAITS_MS[attempt])
  }
}

/** Cloudflare's own API: a refusal is an answer, and only no answer, a limit or an error is asked for again. */
const apiHasAnswered = (response) =>
  response !== null && response.status !== 408 && response.status !== 429 && response.status < 500

/** What each host is asked: the request, what is wrong with an answer (null when it is right), and the line for a right one. */
const QUESTIONS = [
  {
    path: '/api/access/status',
    request: () => ({ headers: { cookie: madeUpCookie() } }),
    problemWith(response) {
      if (response === null) return 'did not answer'
      if (response.ok) return `answered ${response.status}: a made-up session was believed`
      if (response.status !== 401) return `answered ${response.status}, expected 401`
      const isMarked = response.headers.get('www-authenticate') === 'Keel-Session'
      return isMarked ? null : 'answered 401 without the mark of a session that is not known'
    },
    right: 'a made-up session was refused (401)',
  },
  {
    path: '/api/auth/dev',
    request: () => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
    problemWith(response) {
      if (response === null) return 'did not answer for the test sign-in'
      return response.status === 404 ? null : `answered ${response.status} for the test sign-in, expected 404`
    },
    right: 'the test sign-in is not there (404)',
  },
]

/**
 * @param {string[]} projects
 * @param {Parameters<typeof withDefaults>[0]} [given]
 * @returns {Promise<number>} the exit code
 */
export async function main(
  projects,
  given,
) {
  const deps = withDefaults(given)
  const { env, log } = deps
  let failed = projects.length === 0 ? 1 : 0
  if (failed) log('::error::Usage: node scripts/probe-session-hosts.mjs <pages-project>...')
  const fail = (text) => {
    failed = 1
    log(`::error::${text}`)
  }
  for (const project of projects) {
    let hosts
    let unusable
    try {
      const answer = await askUntil(
        apiHasAnswered,
        deps,
        `${API}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/${project}`,
        { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } },
      )
      if (answer?.status !== 200) throw new Error(`Cloudflare answered ${answer?.status ?? 'nothing'}`)
      // Not the parser's own error, which quotes what it could not read.
      const body = await answer.json().catch(() => null)
      if (!body?.result) throw new Error('Cloudflare sent no project')
      ;({ hosts, unusable } = sessionHostsOf(body.result))
    } catch (error) {
      fail(`${project}: its session hosts could not be read. ${error instanceof Error ? error.message : ''}`)
      continue
    }
    if (unusable > 0) fail(`${project}: ${unusable} of the entries in SESSION_HOSTS is not a public hostname.`)
    if (hosts.length === 0 && unusable === 0) log(`${project}: no session host is set, so there is nothing to ask.`)
    for (const [i, host] of hosts.entries()) {
      const name = `${project}, session host ${i + 1} of ${hosts.length}`
      for (const { path, request, problemWith, right } of QUESTIONS) {
        const isSettled = (response) => Boolean(response?.ok) || problemWith(response) === null
        const problem = problemWith(await askUntil(isSettled, deps, `https://${host}${path}`, request()))
        if (problem) fail(`${name} ${problem}.`)
        else log(`${name}: ${right}.`)
      }
    }
  }
  return failed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
