#!/usr/bin/env node
/**
 * Re-run a browser check whose job was cancelled before it ever started.
 *
 *   RUN_ID=<workflow run id> GITHUB_REPOSITORY=<owner/name> GH_TOKEN=... node scripts/retry-unstarted-jobs.mjs
 *
 * Called by .github/workflows/retry-unstarted-jobs.yml when one of the browser workflows finishes. GitHub cancels a job
 * that waited for a runner for 15 minutes or more. That job ran no step: nothing was tested. This asks GitHub to run
 * the failed jobs of that run again.
 *
 * What it retries: a run of one of WATCHED that ended `failure`, or that its gate ended as `cancelled` because nothing
 * had run (scripts/end-unstarted-run.mjs), whose failed or cancelled jobs are all either unstarted (the API lists no
 * step for them) or a gate, and with at least one unstarted job, and that is the newest run of its workflow for its
 * branch and repository. A job that ran a step and failed, or timed out part-way (the slow install that hit the
 * 20-minute limit), has steps, so it is never retried here: that is a real result, or a slowness someone should read.
 * A run that ended `cancelled` before its gate ran was replaced by a newer push (concurrency) or stopped by a person,
 * and is left alone. So is any run that is not the newest of its workflow for the same branch and head repository: the
 * workflows cancel the older run of a group when a newer one starts, so re-running an
 * old one could cancel the newer. That is read from the runs list, which is there for a run on main, a fork's pull
 * request and a closed one alike (a pull request lookup is not).
 *
 * It stops at MAX_ATTEMPTS (a second automatic re-run needs GitHub to send this workflow the end of the first, which
 * its documentation does not promise, so the real number may be one): a run that has already been run that many times (counting manual re-runs) stays red.
 * The gate is not touched: the re-run runs the gate again and it fails unless every engine passed.
 *
 * It takes nothing from the run but its id, and asks the API for the rest.
 */
import { appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/** The workflows this retries, by name. retry-unstarted-jobs.yml lists the same names and a test keeps them equal. */
export const WATCHED = [
  'Verify Goals in a browser',
  'Verify the To review card in a browser',
  'Verify the offline start in a browser',
]

/** A run may be run this many times in all, so an automatic re-run happens at most twice. */
export const MAX_ATTEMPTS = 3

/** The job that fails when an engine did not pass; it ran, so it has steps, and the re-run runs it again. */
const GATE_NAME = / gate$/

/** The conclusions of a job that did not pass; `skipped` is not one. */
export const NOT_PASSED = new Set(['failure', 'cancelled', 'timed_out', 'startup_failure'])

/** A job the API lists no step for never got a runner. */
export const neverRan = (job) => (job.steps ?? []).length === 0

/**
 * Runs of one workflow share a concurrency group by pull request, or by branch for anything else, so a push and a
 * manual run on main replace one another, and a pull request's runs are a group of their own.
 */
function sameGroup(
  a,
  b,
) {
  return (a === 'pull_request') === (b === 'pull_request')
}

/** Whether `other` is a later run of the same workflow, from the same repository's same branch and event. */
function isNewerOnSameBranch(
  other,
  run,
) {
  return (
    other.workflow_id === run.workflow_id &&
    other.head_branch === run.head_branch &&
    other.head_repository?.id === run.head_repository.id &&
    sameGroup(other.event, run.event) &&
    other.run_number > run.run_number
  )
}

/** A value printed in a workflow command, or beside one, as the Actions toolkit escapes it. */
export function escapeCommandData(text) {
  return String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
}

/**
 * Should this run be re-run, and which jobs never started?
 * @param {{ run: object, jobs: object[], sameBranchRuns?: object[] }} input
 *   `sameBranchRuns` is the newest runs of the same workflow on the run's branch, as the API lists them. It may hold
 *   runs of another repository's branch of the same name (a fork's `main`), which are ignored.
 * @returns {{ retry: boolean, reason: string, unstarted: string[] }}
 */
export function decideRetry({ run, jobs, sameBranchRuns = [] }) {
  const no = (
    reason,
    unstarted = [],
  ) => ({ retry: false, reason, unstarted })
  if (!WATCHED.includes(run.name)) return no(`${run.name} is not one of the browser checks`)
  if (run.status !== 'completed') return no('the run has not finished')
  // A run whose gate ran and ended cancelled was ended by the gate itself (scripts/end-unstarted-run.mjs). In a run that
  // a person or a newer push cancelled the gate has no step.
  const endedByGate =
    run.conclusion === 'cancelled' &&
    jobs.some((job) => GATE_NAME.test(job.name) && job.conclusion === 'cancelled' && !neverRan(job))
  if (run.conclusion !== 'failure' && !endedByGate)
    return no(`the run ended ${run.conclusion}, which is not a gate that did not pass`)
  if (!run.head_repository?.id) return no('the repository the run came from is gone')
  if (sameBranchRuns.some((other) => isNewerOnSameBranch(other, run)))
    return no('a newer run of it exists on the branch')

  const notPassed = jobs.filter((job) => NOT_PASSED.has(job.conclusion))
  const unstarted = notPassed.filter(neverRan)
  const names = unstarted.map((job) => job.name)
  if (unstarted.length === 0) return no('every job that did not pass ran at least one step')
  const ran = notPassed.filter((job) => !neverRan(job) && !GATE_NAME.test(job.name))
  if (ran.length > 0) return no(`${ran.map((job) => job.name).join(', ')} ran and did not pass`, names)
  if (run.run_attempt >= MAX_ATTEMPTS) return no(`the run has already been run ${run.run_attempt} times`, names)
  return { retry: true, reason: `${names.join(', ')} never started`, unstarted: names }
}

/** Runs asked for per page, and how many pages at most: 120 of the newest runs of one workflow on one branch. */
const PAGE_SIZE = 30
const MAX_PAGES = 4

/** What the newest-run check reads of each run, so a page is a few kilobytes and not the 25 KB a full run weighs. */
const RUN_FIELDS_JQ =
  '{workflow_runs: [.workflow_runs[] | {id, workflow_id, head_branch, event, run_number, head_repository: {id: .head_repository.id}}]}'

/**
 * The newest runs of the run's workflow on its branch, newest first, read only as far as the decision needs. The API
 * lists newest first, so the page that holds the run itself shows every run newer than it that is on the branch: a
 * newer run is either before it on that page or on an earlier one. Reading stops at the page holding the run, at a
 * newer match, or at a short page; if the run is in none of MAX_PAGES pages it is too far down to be sure of, and
 * `complete` is false.
 */
function branchRuns(
  api,
  repo,
  run,
) {
  const runs = []
  const branch = encodeURIComponent(run.head_branch ?? '')
  for (let page = 1; page <= MAX_PAGES; page++) {
    const path = `repos/${repo}/actions/workflows/${run.workflow_id}/runs?branch=${branch}&per_page=${PAGE_SIZE}&page=${page}`
    const listed = api('GET', path, RUN_FIELDS_JQ).workflow_runs
    runs.push(...listed)
    if (listed.some((other) => other.id === run.id || isNewerOnSameBranch(other, run))) return { runs, complete: true }
    if (listed.length < PAGE_SIZE) return { runs, complete: false }
  }
  return { runs, complete: false }
}

/**
 * Decide, and re-run the failed jobs if so. A call that fails ends in a line saying what could not be read, not a
 * crash: a retry that cannot decide re-runs nothing.
 * @param {{ repo: string, runId: string, api: (method: string, path: string, jq?: string) => any, report?: (line: string, retried?: boolean) => void }} input
 */
export function retryRun({ repo, runId, api, report = () => {} }) {
  if (!/^\d+$/.test(runId)) throw new Error('RUN_ID must be a run id')
  // Job and workflow names come from the run, which a fork's pull request writes, so nothing is printed unescaped.
  const say = (
    line,
    retried,
  ) => report(escapeCommandData(line), retried)
  const giveUp = (
    what,
    error,
  ) => {
    const reason = `could not read ${what} (${error instanceof Error ? error.message.split('\n')[0] : 'failed'})`
    say(`Not re-running run ${runId}: ${reason}.`)
    return { retry: false, reason, unstarted: [] }
  }
  const base = `repos/${repo}/actions/runs/${runId}`
  let run
  let jobs
  let nearby
  try {
    run = api('GET', base)
  } catch (error) {
    return giveUp('the run', error)
  }
  try {
    jobs = api('GET', `${base}/jobs?per_page=100`).jobs
  } catch (error) {
    return giveUp('the run’s jobs', error)
  }
  try {
    nearby = branchRuns(api, repo, run)
  } catch (error) {
    return giveUp('the runs on its branch', error)
  }
  const decision = nearby.complete
    ? decideRetry({ run, jobs, sameBranchRuns: nearby.runs })
    : { retry: false, reason: `the run is not among the newest ${nearby.runs.length} on its branch`, unstarted: [] }
  if (decision.retry) {
    try {
      api('POST', `${base}/rerun-failed-jobs`)
    } catch (error) {
      return giveUp('the answer to the re-run request', error)
    }
    say(
      `Re-running ${run.name} (run ${runId}, attempt ${run.run_attempt} of ${MAX_ATTEMPTS}): ${decision.reason}, so no test ran.`,
      true,
    )
  } else {
    say(`Not re-running ${run.name} (run ${runId}): ${decision.reason}.`)
  }
  return decision
}

/** `gh api` as the injected `api`; the token comes from GH_TOKEN. Output may be large, so the buffer is generous. */
export function ghApi(
  method,
  path,
  jq,
) {
  const args = ['api', '--method', method, path, ...(jq ? ['--jq', jq] : [])]
  const out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return out.trim() === '' ? null : JSON.parse(out)
}

export function main(env = process.env) {
  const summary = env.GITHUB_STEP_SUMMARY
  retryRun({
    repo: env.GITHUB_REPOSITORY ?? '',
    runId: env.RUN_ID ?? '',
    api: ghApi,
    report: (
      line,
      retried,
    ) => {
      console.log(retried ? `::notice title=Retry of a job that never started::${line}` : line)
      if (summary) appendFileSync(summary, `${line}\n`)
    },
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
