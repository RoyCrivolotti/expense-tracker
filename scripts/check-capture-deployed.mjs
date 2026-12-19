#!/usr/bin/env node
/**
 * Fail unless both capture Workers are running the commit being shipped. Only reads.
 *
 *   node scripts/check-capture-deployed.mjs
 *
 * For each Worker: the current deployment must be a single version taking all the traffic, and that version's message,
 * which scripts/deploy-capture.mjs sets, must be the commit (GITHUB_SHA, or HEAD when run by hand). The version must
 * also be bound to its environment's database, as `DB`, and to the secret without which it refuses every push. Anything
 * it cannot read is a failure. An upload made another way names no commit and fails too.
 *
 * Cloudflare can keep answering with the previous version for a short while after an upload, so a Worker that is not yet
 * on the commit is read again every WAIT_STEP_MS, for at most WAIT_LIMIT_MS, and fails only if it never gets there. A
 * wrong binding is not waited on: it belongs to the version, and the version is the right one.
 *
 * Needs CLOUDFLARE_API_TOKEN with Workers Scripts and D1, or a current `wrangler login`.
 */
import { pathToFileURL } from 'node:url'
import { ACCOUNT_ID, cf } from './access-api.mjs'
import { resolveCloudflareToken } from './cloudflare-auth.mjs'
import {
  CAPTURE_ENVIRONMENTS,
  captureTarget,
  findDatabaseId,
  REQUEST_TIMEOUT_MS,
  runGit,
  shippedCommit,
} from './deploy-capture.mjs'

/** How long a Worker has to reach the commit, and how often it is asked meanwhile. */
export const WAIT_LIMIT_MS = 120_000
export const WAIT_STEP_MS = 10_000

/** A problem that a later read can clear: the right version is not serving yet. */
class NotYetThere extends Error {}

/**
 * What a version of the right commit can still have wrong: a database that is another environment's, or no replay secret
 * (a Worker that was deleted comes back from a deploy without it).
 * @param {{ name?: string, type?: string, id?: string, database_id?: string }[]} bindings
 * @param {{ worker: string, database: string }} target
 * @param {string} databaseId
 * @returns {string[]}
 */
function bindingProblems(
  bindings,
  { worker, database },
  databaseId,
) {
  const problems = []
  const db = bindings.find((binding) => binding.name === 'DB' && binding.type === 'd1')
  if ((db?.database_id || db?.id) !== databaseId) {
    problems.push(`${worker} does not have the database ${database} bound as DB`)
  }
  if (!bindings.some((binding) => binding.name === 'CAPTURE_REPLAY_SECRET' && binding.type === 'secret_text')) {
    problems.push(`${worker} has no secret CAPTURE_REPLAY_SECRET, so it refuses every push`)
  }
  return problems
}

/**
 * One look. Throws NotYetThere when the Worker is not serving the commit, and any other error when it could not be read;
 * returns what is wrong with a version of the right commit, or null.
 * @param {string} token
 * @param {string} accountId
 * @param {{ worker: string, database: string }} target
 * @param {string} commit
 * @returns {Promise<string | null>}
 */
async function lookOnce(
  token,
  accountId,
  target,
  commit,
) {
  const { worker } = target
  const script = `/accounts/${accountId}/workers/scripts/${worker}`
  const read = (path) => cf(token, path, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

  // Cloudflare lists the deployment now serving first.
  const current = (await read(`${script}/deployments`))?.deployments?.[0]
  if (!current) throw new NotYetThere(`${worker} has no deployment`)

  const versions = current.versions ?? []
  if (versions.length !== 1 || versions[0].percentage !== 100) {
    const shares = versions.map((v) => `${String(v.version_id).slice(0, 8)} at ${v.percentage}%`).join(', ')
    throw new NotYetThere(`${worker} is not running one version alone (${shares || 'no version listed'})`)
  }

  const version = await read(`${script}/versions/${versions[0].version_id}`)
  const message = version?.annotations?.['workers/message']
  if (message !== commit) {
    const running = message ? `a version of ${message}` : 'a version that names no commit'
    throw new NotYetThere(`${worker} is running ${running}, not ${commit}`)
  }
  const databaseId = await findDatabaseId(token, accountId, target.database)
  return bindingProblems(version.resources?.bindings ?? [], target, databaseId).join('; ') || null
}

/** Answers that a later read will not change: the token is refused, or the thing asked about is not there. */
const CANNOT_HEAL = new Set([401, 403, 404])

/**
 * Looks until the Worker runs the commit, or the time is up. A read that fails (a network error, a rate limit) is tried
 * again like a stale one, since either can clear; a refused token or a missing Worker is not. What was last seen is what
 * is reported, with the time really spent, which runs a little under the limit since the last pause is not taken when it
 * would end past it.
 * @param {string} token
 * @param {string} accountId
 * @param {{ worker: string, database: string }} target
 * @param {string} commit
 * @param {{
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: () => number,
 *   limitMs?: number,
 *   stepMs?: number,
 *   onWait?: (line: string) => void,
 * }} [timing]
 * @returns {Promise<string | null>} what is wrong, or null when the Worker runs the commit as it should
 */
export async function findProblem(
  token,
  accountId,
  target,
  commit,
  {
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    now = Date.now,
    limitMs = WAIT_LIMIT_MS,
    stepMs = WAIT_STEP_MS,
    onWait = () => {},
  } = {},
) {
  const start = now()
  const deadline = start + limitMs
  // The last answer that was a version still on its way, kept when a later read fails outright.
  let behind = ''
  for (;;) {
    let seen
    try {
      return await lookOnce(token, accountId, target, commit)
    } catch (error) {
      if (CANNOT_HEAL.has(error?.status)) throw error
      seen = error instanceof Error ? error.message : String(error)
      if (error instanceof NotYetThere) behind = seen
      else seen = `${target.worker} could not be checked: ${seen}${behind && `; before that, ${behind}`}`
    }
    if (now() + stepMs > deadline) return `${seen} (gave up after ${Math.round((now() - start) / 1000)} s)`
    onWait(`${target.worker} is not there yet (${seen}); reading again in ${Math.round(stepMs / 1000)} s`)
    await sleep(stepMs)
  }
}

/**
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   token?: () => string | null,
 *   git?: (args: string[]) => string,
 *   log?: (line: string) => void,
 *   timing?: Parameters<typeof findProblem>[4],
 * }} [deps]
 * @returns {Promise<number>} the exit code
 */
export async function main(deps = {}) {
  const { env = process.env, token = resolveCloudflareToken, git = runGit, log = console.log, timing } = deps
  const fail = (text) => log(`::error::${text}`)
  // In the ship job this runs after everything it could report on.
  const sayWhereThingsStand = () => {
    if (env.GITHUB_ACTIONS) {
      log('Both Pages projects and both capture deploy steps had already run. The check changes nothing.')
    }
  }
  let commit
  let apiToken
  try {
    commit = shippedCommit(env, git)
    apiToken = token()
    if (!apiToken) throw new Error('CLOUDFLARE_API_TOKEN is not set, and there is no wrangler login')
  } catch (error) {
    fail(`Could not check the capture Workers. ${error instanceof Error ? error.message : String(error)}`)
    sayWhereThingsStand()
    return 1
  }
  const accountId = env.CLOUDFLARE_ACCOUNT_ID || ACCOUNT_ID

  let failed = 0
  // Both are read even when the first is wrong, so one run says everything that needs doing.
  for (const environment of CAPTURE_ENVIRONMENTS) {
    let worker = `The ${environment} capture Worker`
    let problem
    try {
      const target = captureTarget(environment, env)
      worker = target.worker
      problem = await findProblem(apiToken, accountId, target, commit, { onWait: log, ...timing })
    } catch (error) {
      problem = `${worker} could not be checked: ${error instanceof Error ? error.message : String(error)}`
    }
    if (problem) {
      failed = 1
      fail(problem)
    } else log(`${worker}: running ${commit}`)
  }
  if (failed) {
    sayWhereThingsStand()
    log('See docs/CAPTURE-WORKER.md, "When the deploy or its check fails".')
  }
  return failed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
