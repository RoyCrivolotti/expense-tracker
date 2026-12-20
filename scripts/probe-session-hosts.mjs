#!/usr/bin/env node
/**
 * After a deploy: ask every host of the app's own sign-in whether it refuses a made-up session, whether the test
 * sign-in is a 404 there, and whether its public pages have a mark left. Writes nothing.
 *
 *   node scripts/probe-session-hosts.mjs <pages-project>... [--staging <pages-project>]
 *
 * The hosts are the project's own `SESSION_HOSTS`, read from its production settings, so this needs no list of them
 * here. A project without the setting has none, and passes. Each host gets two requests, and one for each public page:
 *
 * - its status, with a session cookie made up on the spot, must be the 401 that says the session is not known
 *   (`WWW-Authenticate: Keel-Session`). A 401 without that header means another check answered;
 * - `POST /api/auth/dev` with an empty object must be a 404. Were the route there, that body is a 400 and signs in nobody;
 * - each public page (docs/PUBLIC-PAGES.md) must answer as itself to someone who is not signed in, and with nothing
 *   marked as not settled or not built. On a staging project a mark is a warning: the sign-in is tried there before the
 *   pages are done, and a run that always ends red would hide a session that was believed.
 *
 * Cloudflare can serve the version before this one for a moment after a deploy, so a wrong answer is asked for again,
 * over about 30 seconds, and the last one counts. Only a made-up session or a test sign-in that succeeds fails at once.
 *
 * The Actions log of this repo is public, so a host is named by its place in the setting, and nothing an answer held is
 * printed. Needs CLOUDFLARE_API_TOKEN with Pages read, and CLOUDFLARE_ACCOUNT_ID.
 */
import { pathToFileURL } from 'node:url'
import { PUBLIC_PAGES, isItsOwnPage, openMarks } from './publicPageMarks.mjs'

const API = 'https://api.cloudflare.com/client/v4'
const TIMEOUT_MS = 20_000
/** Between one try and the next: 30 seconds in all. */
const WAITS_MS = [2_000, 4_000, 8_000, 16_000]
/** As the server reads an entry (`functions/_shared/auth/sessionHosts.ts`): anything else is ignored there. */
const BARE_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

/**
 * The session hosts a Pages project is deployed with, and how many entries of the setting are not hostnames. Throws when
 * the answer does not hold what it takes to say so.
 * @param {unknown} project the `result` of Cloudflare's answer for the project
 * @returns {{ hosts: string[], unusable: number }}
 */
export function sessionHostsOf(project) {
  const variables = /** @type {any} */ (project)?.deployment_configs?.production?.env_vars
  // Both projects have variables there, so an answer without any is not one that says there is no host.
  if (variables === null || typeof variables !== 'object' || Array.isArray(variables)) {
    throw new Error(
      'Cloudflare’s answer lacks the project’s production variables (deployment_configs.production.env_vars)',
    )
  }
  const setting = variables.SESSION_HOSTS
  if (setting === undefined || setting === null) return { hosts: [], unusable: 0 }
  if (setting.type !== 'plain_text') throw new Error('SESSION_HOSTS is not a plain variable, so it cannot be read')
  if (typeof setting.value !== 'string') throw new Error('Cloudflare’s answer lacks the value of SESSION_HOSTS')
  const entries = setting.value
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
    if ((await isSettled(response)) || attempt === WAITS_MS.length) return response
    await wait(WAITS_MS[attempt])
  }
}

/** Cloudflare's own API: a refusal is an answer, and only no answer, a limit or an error is asked for again. */
const apiHasAnswered = (response) =>
  response !== null && response.status !== 408 && response.status !== 429 && response.status < 500

/**
 * What each host is asked: the request, what is wrong with an answer (null when it is right), the line for a right one,
 * and whether an answer is too bad to ask again.
 */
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
    isFinal: (response) => Boolean(response?.ok),
  },
  {
    path: '/api/auth/dev',
    request: () => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
    problemWith(response) {
      if (response === null) return 'did not answer for the test sign-in'
      return response.status === 404 ? null : `answered ${response.status} for the test sign-in, expected 404`
    },
    right: 'the test sign-in is not there (404)',
    isFinal: (response) => Boolean(response?.ok),
  },
  ...PUBLIC_PAGES.map((page) => ({
    path: page.path,
    request: () => ({}),
    async problemWith(response) {
      if (response === null) return `did not answer for ${page.path}`
      if (response.status !== 200) return `answered ${response.status} for ${page.path}, expected 200`
      const html = await response.text().catch(() => '')
      if (!isItsOwnPage(page, html)) return `answered for ${page.path} with a page that is not its own`
      const marks = openMarks(html)
      return marks && { open: `answered for ${page.path} with a page that ${marks}` }
    },
    right: `${page.path} is open and has no mark left`,
  })),
]

/**
 * The session hosts of a Pages project, as Cloudflare has them now. Throws when they cannot be read.
 * @param {string} project
 * @param {Parameters<typeof withDefaults>[0]} [given]
 */
export async function readSessionHosts(
  project,
  given,
) {
  const deps = withDefaults(given)
  const answer = await askUntil(
    apiHasAnswered,
    deps,
    `${API}/accounts/${deps.env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/${project}`,
    { headers: { authorization: `Bearer ${deps.env.CLOUDFLARE_API_TOKEN}` } },
  )
  if (answer?.status !== 200) throw new Error(`Cloudflare answered ${answer?.status ?? 'nothing'}`)
  // Not the parser's own error, which quotes what it could not read.
  const body = await answer.json().catch(() => null)
  if (body?.success !== true || !body.result) throw new Error('Cloudflare sent no project')
  return sessionHostsOf(body.result)
}

/**
 * What is wrong with a host's answer to a question, once it is right, not worth asking again, or the last. Null when
 * right, and `{ open }` for a page that is right but for its marks.
 * @returns {Promise<string | { open: string } | null>}
 */
async function problemOn(
  host,
  question,
  mayHaveMarks,
  deps,
) {
  let problem = null
  await askUntil(
    async (response) => {
      problem = await question.problemWith(response)
      return problem === null || Boolean(question.isFinal?.(response)) || (mayHaveMarks && Boolean(problem.open))
    },
    deps,
    `https://${host}${question.path}`,
    question.request(),
  )
  return problem
}

/**
 * `<project>... [--staging <project>]`, or null when that is not what it is.
 * @param {string[]} argv
 * @returns {{ project: string, isStaging: boolean }[] | null}
 */
function projectsOf(argv) {
  const at = argv.indexOf('--staging')
  const live = at === -1 ? argv : argv.slice(0, at)
  const staging = at === -1 ? [] : argv.slice(at + 1)
  const isWrong = argv.length === 0 || (at !== -1 && staging.length !== 1)
  if (isWrong || [...live, ...staging].some((name) => name.startsWith('-'))) return null
  return [
    ...live.map((project) => ({ project, isStaging: false })),
    ...staging.map((project) => ({ project, isStaging: true })),
  ]
}

/**
 * @param {string[]} argv
 * @param {Parameters<typeof withDefaults>[0]} [given]
 * @returns {Promise<number>} the exit code
 */
export async function main(
  argv,
  given,
) {
  const deps = withDefaults(given)
  const { log } = deps
  const projects = projectsOf(argv)
  if (!projects) {
    log('::error::Usage: node scripts/probe-session-hosts.mjs <pages-project>... [--staging <pages-project>]')
    return 1
  }
  let failed = 0
  const fail = (text) => {
    failed = 1
    log(`::error::${text}`)
  }
  for (const { project, isStaging } of projects) {
    let hosts
    let unusable
    try {
      ;({ hosts, unusable } = await readSessionHosts(project, deps))
    } catch (error) {
      fail(`${project}: its session hosts could not be read. ${error instanceof Error ? error.message : ''}`)
      continue
    }
    if (unusable > 0) fail(`${project}: ${unusable} of the entries in SESSION_HOSTS is not a public hostname.`)
    if (hosts.length === 0 && unusable === 0) log(`${project}: no session host is set, so there is nothing to ask.`)
    for (const [i, host] of hosts.entries()) {
      const name = `${project}, session host ${i + 1} of ${hosts.length}`
      for (const question of QUESTIONS) {
        const problem = await problemOn(host, question, isStaging, deps)
        if (problem === null) log(`${name}: ${question.right}.`)
        else if (isStaging && problem.open) log(`::warning::${name} ${problem.open}.`)
        else fail(`${name} ${problem.open ?? problem}.`)
      }
    }
  }
  return failed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}
