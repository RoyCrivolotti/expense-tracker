#!/usr/bin/env node
/**
 * Ends a browser check's run as cancelled, and not as failed, when its engine jobs never ran.
 *
 *   GITHUB_REPOSITORY=<owner/name> GITHUB_RUN_ID=<id> GITHUB_RUN_ATTEMPT=<n> GH_TOKEN=... node scripts/end-unstarted-run.mjs
 *
 * GitHub cancels a job that waited too long for a runner, and the gate after it used to go red as if the code had
 * failed. The gate of each browser workflow calls this when no job failed and at least one was cancelled. If every
 * cancelled job ran no step, nothing was tested: this says "Not run" on the run's page and cancels the run, so the gate
 * and the run read "cancelled". That is not a pass either, for a person or for a required check, and
 * scripts/retry-unstarted-jobs.mjs then runs the jobs again.
 *
 * In every other case it only says why, and the gate's own step after it fails the job as before: a job cut off part-way
 * (its time limit), an answer that cannot be read, or a token that may not cancel (a fork's pull request has a read-only
 * one).
 */
import { pathToFileURL } from 'node:url'
import { escapeCommandData, ghApi, neverRan, NOT_PASSED } from './retry-unstarted-jobs.mjs'

/** How long to wait for GitHub to end this job after it accepted the cancel; it took seconds when tried. */
const CANCEL_WAIT_MS = 120_000

/**
 * The jobs that never ran, or none when any job that did not pass ran a step, since that one has a result to read.
 * @param {object[]} jobs
 * @returns {string[]}
 */
export function onlyUnstarted(jobs) {
  const notPassed = jobs.filter((job) => NOT_PASSED.has(job.conclusion))
  return notPassed.every(neverRan) ? notPassed.map((job) => job.name) : []
}

/**
 * @param {{ repo: string, runId: string, attempt: string, api: (method: string, path: string) => any, report?: (line: string) => void }} input
 * @returns {boolean} whether the run was asked to end as cancelled
 */
export function endUnstartedRun({ repo, runId, attempt, api, report = () => {} }) {
  const base = `repos/${repo}/actions/runs/${runId}`
  try {
    const names = onlyUnstarted(api('GET', `${base}/attempts/${attempt}/jobs?per_page=100`).jobs)
    if (names.length === 0) {
      report('A job that did not pass ran at least one step, so the gate fails.')
      return false
    }
    // Said before the cancel, which ends this job.
    report(
      `::warning title=Not run::${escapeCommandData(names.join(', '))} never got a runner, so nothing was tested. This is not a result about the code.`,
    )
    api('POST', `${base}/cancel`)
    return true
  } catch (error) {
    const why = error instanceof Error ? error.message.split('\n')[0] : 'failed'
    report(escapeCommandData(`Could not end the run as cancelled (${why}), so the gate fails.`))
    return false
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  const ending = endUnstartedRun({
    repo: env.GITHUB_REPOSITORY ?? '',
    runId: env.GITHUB_RUN_ID ?? '',
    attempt: env.GITHUB_RUN_ATTEMPT ?? '1',
    api: ghApi,
    report: (line) => console.log(line),
  })
  if (ending) await new Promise((resolve) => setTimeout(resolve, CANCEL_WAIT_MS))
}
