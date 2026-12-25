// @vitest-environment node
// scripts/end-unstarted-run.mjs against the shapes the Actions API returns. Nothing here reaches the network.
import { describe, expect, it } from 'vitest'
import { endUnstartedRun, onlyUnstarted } from './end-unstarted-run.mjs'

const STEP = { name: 'Set up job', status: 'completed', conclusion: 'success' }
const ran = (
  name: string,
  conclusion: string | null,
) => ({ name, conclusion, steps: [STEP] })
const neverStarted = (name: string) => ({ name, conclusion: 'cancelled', steps: [] })
/** The gate as the API lists it while it is the one asking. */
const gate = ran('offline-start gate', null)

function end(
  jobs: object[],
  fail: (path: string) => boolean = () => false,
) {
  const calls: string[] = []
  const lines: string[] = []
  const ending = endUnstartedRun({
    repo: 'o/r',
    runId: '42',
    attempt: '2',
    api: (
      method: string,
      path: string,
    ) => {
      calls.push(`${method} ${path}`)
      if (fail(path)) throw new Error('HTTP 403\nResource not accessible by integration')
      return method === 'GET' ? { jobs } : null
    },
    report: (line) => lines.push(line),
  })
  return { ending, calls, lines }
}

describe('onlyUnstarted', () => {
  it('names the jobs that never got a runner', () => {
    const jobs = [ran('offline-start (chromium)', 'success'), neverStarted('offline-start (webkit)'), gate]
    expect(onlyUnstarted(jobs)).toEqual(['offline-start (webkit)'])
  })

  it('names none when a job failed, or was cut off part-way, beside one that never started', () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
      const jobs = [ran('offline-start (chromium)', conclusion), neverStarted('offline-start (webkit)'), gate]
      expect(onlyUnstarted(jobs), conclusion).toEqual([])
    }
  })

  it('names none when every job passed or was skipped', () => {
    const skipped = { name: 'x', conclusion: 'skipped', steps: [] }
    expect(onlyUnstarted([ran('offline-start (chromium)', 'success'), skipped, gate])).toEqual([])
  })
})

describe('endUnstartedRun', () => {
  it('says what did not run, then cancels the run, reading this attempt’s jobs', () => {
    const { ending, calls, lines } = end([neverStarted('offline-start (webkit)'), gate])
    expect(ending).toBe(true)
    expect(calls).toEqual([
      'GET repos/o/r/actions/runs/42/attempts/2/jobs?per_page=100',
      'POST repos/o/r/actions/runs/42/cancel',
    ])
    expect(lines).toEqual([
      '::warning title=Not run::offline-start (webkit) never got a runner, so nothing was tested. This is not a result about the code.',
    ])
  })

  it('cancels nothing when a job ran and did not pass, so the gate goes on to fail', () => {
    const { ending, calls } = end([ran('offline-start (webkit)', 'cancelled'), gate])
    expect(ending).toBe(false)
    expect(calls.some((call) => call.startsWith('POST'))).toBe(false)
  })

  it('leaves the gate to fail when the jobs cannot be read or the token may not cancel, as on a fork’s pull request', () => {
    for (const part of ['/jobs', '/cancel']) {
      const { ending, lines } = end([neverStarted('offline-start (webkit)'), gate], (path) => path.includes(part))
      expect(ending, part).toBe(false)
      expect(lines.at(-1), part).toBe('Could not end the run as cancelled (HTTP 403), so the gate fails.')
    }
  })
})
