// @vitest-environment node
// scripts/retry-unstarted-jobs.mjs against the shapes the Actions API returns. Nothing here reaches the network.
import { describe, expect, it } from 'vitest'
import { decideRetry, escapeCommandData, MAX_ATTEMPTS, retryRun } from './retry-unstarted-jobs.mjs'

const STEP = { name: 'Set up job', status: 'completed', conclusion: 'success' }
const ran = (
  name: string,
  conclusion: string,
) => ({ name, conclusion, status: 'completed', steps: [STEP, STEP] })
// What the API listed for the stalls of 2-4 December 2026: cancelled after about 15 minutes, no runner, no step.
const neverStarted = (name: string) => ({
  name,
  conclusion: 'cancelled',
  status: 'completed',
  runner_name: '',
  steps: [],
})

const GOALS = 'Verify Goals in a browser'
const run = (over: object = {}) => ({
  id: 1,
  name: GOALS,
  status: 'completed',
  conclusion: 'failure',
  run_attempt: 1,
  head_sha: 'aaa',
  workflow_id: 11,
  head_branch: 'feature',
  head_repository: { id: 5 },
  event: 'pull_request',
  run_number: 10,
  pull_requests: [{ number: 7 }],
  ...over,
})
const later = (over: object = {}) => run({ id: 2, run_number: 11, status: 'in_progress', conclusion: null, ...over })
const passing = [ran('goals-browser (chromium 1/4)', 'success'), ran('goals-browser (chromium 2/4)', 'success')]
const gate = ran('goals-browser gate', 'failure')

describe('decideRetry', () => {
  it('retries a run whose WebKit job never started and whose gate failed because of it', () => {
    const d = decideRetry({ run: run(), jobs: [...passing, neverStarted('goals-browser (webkit 1/1)'), gate] })
    expect(d).toEqual({
      retry: true,
      reason: 'goals-browser (webkit 1/1) never started',
      unstarted: ['goals-browser (webkit 1/1)'],
    })
  })

  it('retries when two jobs never started, as on a run with two Mac jobs', () => {
    const jobs = [neverStarted('review-browser (webkit)'), neverStarted('offline-start (webkit)'), gate]
    expect(decideRetry({ run: run(), jobs }).unstarted).toHaveLength(2)
  })

  it('never retries a job that ran a step and failed', () => {
    const jobs = [...passing, ran('goals-browser (webkit 1/1)', 'failure'), gate]
    const d = decideRetry({ run: run(), jobs })
    expect(d.retry).toBe(false)
    expect(d.reason).toMatch(/every job that did not pass ran at least one step/)
  })

  it('never retries a job that timed out part-way, such as a slow install that hit the limit', () => {
    const jobs = [...passing, ran('review-browser (chromium)', 'cancelled'), ran('x gate', 'failure')]
    expect(decideRetry({ run: run({ name: 'Verify the To review card in a browser' }), jobs }).retry).toBe(false)
  })

  it('leaves the run alone when a started job failed beside the one that never started', () => {
    const jobs = [ran('goals-browser (chromium 1/4)', 'failure'), neverStarted('goals-browser (webkit 1/1)'), gate]
    const d = decideRetry({ run: run(), jobs })
    expect(d.retry).toBe(false)
    expect(d.reason).toBe('goals-browser (chromium 1/4) ran and did not pass')
  })

  it('stops at the cap: two automatic re-runs, then the run stays red', () => {
    const jobs = [neverStarted('goals-browser (webkit 1/1)'), gate]
    expect(decideRetry({ run: run({ run_attempt: MAX_ATTEMPTS - 1 }), jobs }).retry).toBe(true)
    const d = decideRetry({ run: run({ run_attempt: MAX_ATTEMPTS }), jobs })
    expect(d.retry).toBe(false)
    expect(d.reason).toMatch(/already been run 3 times/)
  })

  it('ignores a run replaced by a newer push, which ends cancelled', () => {
    const jobs = [neverStarted('goals-browser (webkit 1/1)'), neverStarted('goals-browser gate')]
    expect(decideRetry({ run: run({ conclusion: 'cancelled' }), jobs }).retry).toBe(false)
  })

  it('retries a run that its own gate ended as cancelled because a job never started', () => {
    const jobs = [...passing, neverStarted('goals-browser (webkit 1/1)'), ran('goals-browser gate', 'cancelled')]
    expect(decideRetry({ run: run({ conclusion: 'cancelled' }), jobs })).toMatchObject({
      retry: true,
      unstarted: ['goals-browser (webkit 1/1)'],
    })
  })

  it('leaves a cancelled run alone when its gate was not the one that ended it', () => {
    const stopped = [neverStarted('goals-browser (webkit 1/1)'), ran('goals-browser (chromium 1/4)', 'cancelled')]
    expect(decideRetry({ run: run({ conclusion: 'cancelled' }), jobs: stopped }).retry).toBe(false)
    const gateDone = [neverStarted('goals-browser (webkit 1/1)'), gate]
    expect(decideRetry({ run: run({ conclusion: 'cancelled' }), jobs: gateDone }).retry).toBe(false)
  })

  it('ignores a run that passed, one that is still going, and another workflow', () => {
    const jobs = [neverStarted('goals-browser (webkit 1/1)'), gate]
    expect(decideRetry({ run: run({ conclusion: 'success' }), jobs }).retry).toBe(false)
    expect(decideRetry({ run: run({ status: 'in_progress', conclusion: null }), jobs }).retry).toBe(false)
    expect(decideRetry({ run: run({ name: 'Verify' }), jobs }).retry).toBe(false)
  })

  const stalled = [neverStarted('goals-browser (webkit 1/1)'), gate]

  it('ignores a run that a newer run of the same workflow and branch has replaced', () => {
    const d = decideRetry({ run: run(), jobs: stalled, sameBranchRuns: [later(), run()] })
    expect(d).toMatchObject({ retry: false, reason: 'a newer run of it exists on the branch' })
  })

  it('retries the newest run on the branch, as a run on main, a fork’s or a closed PR’s has no pull request to ask', () => {
    const main = run({ event: 'push', head_branch: 'main', pull_requests: [] })
    expect(decideRetry({ run: main, jobs: stalled, sameBranchRuns: [main] }).retry).toBe(true)
    const fork = run({ head_repository: { id: 99 }, pull_requests: [] })
    expect(decideRetry({ run: fork, jobs: stalled, sameBranchRuns: [fork] }).retry).toBe(true)
    const closed = run({ pull_requests: [] })
    expect(decideRetry({ run: closed, jobs: stalled, sameBranchRuns: [closed] }).retry).toBe(true)
  })

  it('is replaced by a push on main, a fork branch and a closed PR’s branch alike', () => {
    const main = run({ event: 'push', head_branch: 'main', pull_requests: [] })
    expect(
      decideRetry({ run: main, jobs: stalled, sameBranchRuns: [later({ event: 'push', head_branch: 'main' })] }).retry,
    ).toBe(false)
    const fork = run({ head_repository: { id: 99 }, pull_requests: [] })
    expect(
      decideRetry({ run: fork, jobs: stalled, sameBranchRuns: [later({ head_repository: { id: 99 } })] }).retry,
    ).toBe(false)
  })

  it('lets a manual run on main replace a push, since both share the branch’s concurrency group, but not a pull request’s run', () => {
    const push = run({ event: 'push', head_branch: 'main', pull_requests: [] })
    const manual = later({ event: 'workflow_dispatch', head_branch: 'main' })
    expect(decideRetry({ run: push, jobs: stalled, sameBranchRuns: [manual] }).retry).toBe(false)
    expect(decideRetry({ run: push, jobs: stalled, sameBranchRuns: [later({ head_branch: 'main' })] }).retry).toBe(true)
  })

  it('does not mistake another repository’s branch of the same name, another workflow or another event for a newer run', () => {
    const others = [
      later({ head_repository: { id: 99 } }),
      later({ workflow_id: 12 }),
      later({ head_branch: 'other' }),
      run({ run_number: 9 }),
    ]
    expect(decideRetry({ run: run(), jobs: stalled, sameBranchRuns: others }).retry).toBe(true)
  })

  it('leaves a run alone when its repository can no longer be told', () => {
    expect(decideRetry({ run: run({ head_repository: null }), jobs: stalled }).retry).toBe(false)
  })

  it('does not count a skipped job, which has no steps either', () => {
    const jobs = [{ name: 'goals-browser (webkit 1/1)', conclusion: 'skipped', steps: [] }, gate]
    expect(decideRetry({ run: run(), jobs }).retry).toBe(false)
  })

  it('treats a missing step list as no steps', () => {
    const jobs = [{ name: 'goals-browser (webkit 1/1)', conclusion: 'cancelled' }, gate]
    expect(decideRetry({ run: run(), jobs }).retry).toBe(true)
  })
})

describe('retryRun', () => {
  /** `older` runs sit below the run in the list, as the API lists newest first. */
  function fake(
    runOver: object,
    jobs: object[],
    newer: object[] = [],
    older: object[] = [],
    fail: (
      path: string,
      method: string,
    ) => boolean = () => false,
  ) {
    const calls: string[] = []
    const api = (
      method: string,
      path: string,
    ) => {
      calls.push(`${method} ${path}`)
      if (fail(path, method)) throw new Error('HTTP 502\nbad gateway')
      if (path.endsWith('/jobs?per_page=100')) return { jobs }
      if (path.includes('/workflows/')) {
        const size = Number(/per_page=(\d+)/.exec(path)?.[1])
        const page = Number(/&page=(\d+)/.exec(path)?.[1])
        return { workflow_runs: [...newer, run(runOver), ...older].slice((page - 1) * size, page * size) }
      }
      if (method === 'POST') return null
      return run(runOver)
    }
    return { api, calls }
  }

  it('asks GitHub to re-run the failed jobs and says which job never started', () => {
    const { api, calls } = fake({}, [neverStarted('goals-browser (webkit 1/1)'), gate])
    const lines: string[] = []
    retryRun({ repo: 'o/r', runId: '42', api, report: (line) => lines.push(line) })
    expect(calls).toEqual([
      'GET repos/o/r/actions/runs/42',
      'GET repos/o/r/actions/runs/42/jobs?per_page=100',
      'GET repos/o/r/actions/workflows/11/runs?branch=feature&per_page=30&page=1',
      'POST repos/o/r/actions/runs/42/rerun-failed-jobs',
    ])
    expect(lines).toEqual([
      `Re-running ${GOALS} (run 42, attempt 1 of 3): goals-browser (webkit 1/1) never started, so no test ran.`,
    ])
  })

  it('posts nothing when the decision is no', () => {
    const { api, calls } = fake({}, [ran('goals-browser (webkit 1/1)', 'failure'), gate])
    const lines: string[] = []
    retryRun({ repo: 'o/r', runId: '42', api, report: (line) => lines.push(line) })
    expect(calls.some((call) => call.startsWith('POST'))).toBe(false)
    expect(lines[0]).toMatch(/^Not re-running/)
  })

  it('posts nothing for a run that a newer run has replaced', () => {
    const { api, calls } = fake({}, [neverStarted('goals-browser (webkit 1/1)'), gate], [later()])
    retryRun({ repo: 'o/r', runId: '42', api })
    expect(calls.some((call) => call.startsWith('POST'))).toBe(false)
  })

  it('looks the branch up the same way for a run on main, and encodes the name it asks with', () => {
    const { api, calls } = fake({ head_branch: 'a&b#c', pull_requests: [] }, [
      neverStarted('goals-browser (webkit 1/1)'),
      gate,
    ])
    retryRun({ repo: 'o/r', runId: '42', api })
    expect(calls[2]).toBe('GET repos/o/r/actions/workflows/11/runs?branch=a%26b%23c&per_page=30&page=1')
    expect(calls.at(-1)).toBe('POST repos/o/r/actions/runs/42/rerun-failed-jobs')
  })

  it('prints nothing a fork could turn into a workflow command', () => {
    const hostile = 'x\n::error::pwned\r%0A'
    const { api } = fake({}, [ran(hostile, 'failure'), neverStarted('goals-browser (webkit 1/1)'), gate])
    const lines: string[] = []
    retryRun({ repo: 'o/r', runId: '42', api, report: (line) => lines.push(line) })
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toMatch(/[\r\n]/)
    expect(lines[0]).toContain('x%0A::error::pwned%0D%250A')
  })

  // main's list was 1.3 MB at 100 runs a page, which overran the 1 MiB `gh` output limit: ask for little.
  it('reads a long branch history a small page at a time and stops at the page holding the run', () => {
    const noise = Array.from({ length: 300 }, (_, n) => run({ id: 1000 + n, event: 'push', run_number: 5 }))
    const { api, calls } = fake({}, [neverStarted('goals-browser (webkit 1/1)'), gate], [], noise)
    const lines: string[] = []
    retryRun({ repo: 'o/r', runId: '42', api, report: (line) => lines.push(line) })
    const asked = calls.filter((call) => call.includes('/workflows/'))
    expect(asked).toEqual(['GET repos/o/r/actions/workflows/11/runs?branch=feature&per_page=30&page=1'])
    expect(lines[0]).toMatch(/^Re-running/)
  })

  it('pages on while the run is not yet in sight, and stops at a newer one', () => {
    const newer = Array.from({ length: 70 }, (_, n) =>
      run({ id: 2000 + n, head_repository: { id: 99 }, run_number: 99 }),
    )
    const { api, calls } = fake({}, [neverStarted('goals-browser (webkit 1/1)'), gate], newer)
    retryRun({ repo: 'o/r', runId: '42', api })
    expect(calls.filter((call) => call.includes('/workflows/'))).toHaveLength(3)
    expect(calls.at(-1)).toMatch(/^POST/)
    const replaced = fake({}, [neverStarted('goals-browser (webkit 1/1)'), gate], [...newer, later()])
    retryRun({ repo: 'o/r', runId: '42', api: replaced.api })
    expect(replaced.calls.some((call) => call.startsWith('POST'))).toBe(false)
  })

  it('does not decide on a run it cannot find among the newest 120', () => {
    const newer = Array.from({ length: 130 }, (_, n) =>
      run({ id: 2000 + n, head_repository: { id: 99 }, run_number: 99 }),
    )
    const { api, calls } = fake({}, [neverStarted('goals-browser (webkit 1/1)'), gate], newer)
    const lines: string[] = []
    retryRun({ repo: 'o/r', runId: '42', api, report: (line) => lines.push(line) })
    expect(calls.some((call) => call.startsWith('POST'))).toBe(false)
    expect(lines[0]).toMatch(/not among the newest 120 on its branch/)
  })

  it('ends in a line, not a crash, when a call fails, and re-runs nothing', () => {
    for (const [fails, what] of [
      ['actions/runs/42', 'the run'],
      ['/jobs', 'the run’s jobs'],
      ['/workflows/', 'the runs on its branch'],
      ['rerun-failed-jobs', 'the answer to the re-run request'],
    ] as const) {
      const stalled = [neverStarted('goals-browser (webkit 1/1)'), gate]
      const { api } = fake(
        {},
        stalled,
        [],
        [],
        (path) => path.endsWith(fails) || (fails !== 'actions/runs/42' && path.includes(fails)),
      )
      const lines: string[] = []
      const decision = retryRun({ repo: 'o/r', runId: '42', api, report: (line) => lines.push(line) })
      expect(decision.retry, what).toBe(false)
      expect(lines, what).toEqual([`Not re-running run 42: could not read ${what} (HTTP 502).`])
    }
  })

  it('refuses an id that is not a number, so nothing from the event reaches a path', () => {
    const { api } = fake({}, [])
    expect(() => retryRun({ repo: 'o/r', runId: '1/../2', api })).toThrow('RUN_ID must be a run id')
  })
})

describe('escapeCommandData', () => {
  it('escapes percent first, then carriage returns and line feeds, as the Actions toolkit does', () => {
    expect(escapeCommandData('100%\r\nnext\n')).toBe('100%25%0D%0Anext%0A')
  })
})
