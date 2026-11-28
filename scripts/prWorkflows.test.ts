// @vitest-environment node
// What the workflows promise about when each check runs on a pull request. A job or step skipped by its `if:` reads
// as passing on GitHub, so every condition is written down here: adding, loosening or dropping one fails a test. So
// does anything that lets a failing check end green, such as `continue-on-error` or `|| true` after its command.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(ROOT, '.github/workflows', file), 'utf8')
const ci = read('ci.yml')
const screenshots = read('pr-screenshots.yml')
const verify = read('verify.yml')
const baseChange = read('verify-base-change.yml')

/** A workflow without its comments, which may name what the code must not do. */
const code = (workflow: string) => workflow.replace(/^ *#.*\n/gm, '')

/**
 * The activity types a workflow's `pull_request` trigger lists. The trigger must hold nothing else: a `branches:`
 * filter matches the PR's base, so it would give a stacked PR no checks, and `paths:` would skip them for some files.
 */
function pullRequestTypes(workflow: string): string[] {
  const trigger = /\n {2}pull_request:\n((?: {4}.*\n)*)/.exec(code(workflow))?.[1]
  expect(trigger, 'pull_request trigger').toBeDefined()
  const types = /^ {4}types: \[([^\]]*)\]\n$/.exec(trigger ?? '')?.[1]
  expect(types, `pull_request trigger is its types alone:\n${trigger}`).toBeDefined()
  return (types ?? '').split(',').map((type) => type.trim())
}

/** Every `run:` line in a workflow that mentions this script, as written. */
const runs = (
  workflow: string,
  script: string,
) =>
  code(workflow)
    .split('\n')
    .filter((line) => /^ *(?:- )?run: /.test(line) && line.includes(script))
    .map((line) => line.trim())

/** Every `if:` in a workflow, in order. */
const conditions = (workflow: string) => Array.from(workflow.matchAll(/^ *(?:- )?if: (.+)$/gm), (m) => m[1])

/** One job, from its key to the next job. */
function job(
  workflow: string,
  name: string,
): string {
  const start = workflow.indexOf(`\n  ${name}:\n`)
  expect(start, name).toBeGreaterThan(-1)
  const end = workflow.slice(start + 1).search(/\n {2}[\w-]+:\n/)
  return end === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + end)
}

describe('ci.yml', () => {
  it('has no condition but the gate’s and the two that keep base-branch work to pull requests', () => {
    expect(conditions(ci)).toEqual([
      '${{ !cancelled() }}',
      "github.event_name == 'pull_request'",
      "github.event_name == 'pull_request'",
    ])
  })

  it('runs the gate after a failed job, so the failure reaches it, and fails unless every job passed', () => {
    const gate = job(ci, 'gate')
    expect(gate).toContain('needs: [lint, static, test]')
    expect(gate).toContain('if: ${{ !cancelled() }}')
    expect(gate).toContain("for result in ${{ join(needs.*.result, ' ') }}; do")
    expect(gate).toContain('[ "$result" = success ] || exit 1')
  })

  it('lets no job or step fail without failing the run', () => {
    expect(code(ci)).not.toContain('continue-on-error')
  })

  it('measures diff coverage against the live tip of the PR’s base branch, and nothing can excuse a failure', () => {
    expect(runs(ci, 'coverage:diff')).toEqual(['run: npm run coverage:diff -- --base "origin/$BASE_REF"'])
  })
})

// Verify used to run on every `edited` event too. It still runs on everything else, and the one edit that can change a
// check in ci.yml, a change of base branch, runs it from verify-base-change.yml.
describe('verify.yml', () => {
  it('runs ci.yml on every push and reopen, with no condition that could skip it', () => {
    expect(pullRequestTypes(verify)).toEqual(['opened', 'synchronize', 'reopened'])
    expect(conditions(verify)).toEqual([])
    expect(verify).toContain('uses: ./.github/workflows/ci.yml')
    expect(code(verify)).not.toContain('continue-on-error')
  })

  it('lets a newer push replace a run on the same PR', () => {
    expect(verify).toContain('group: expense-tracker-verify-${{ github.event.pull_request.number }}')
    expect(verify).toContain('cancel-in-progress: true')
  })
})

describe('verify-base-change.yml', () => {
  it('runs ci.yml on an edit that changed the base branch, and only then', () => {
    expect(pullRequestTypes(baseChange)).toEqual(['edited'])
    expect(conditions(baseChange)).toEqual(['github.event.changes.base'])
    expect(baseChange).toContain('uses: ./.github/workflows/ci.yml')
    expect(code(baseChange)).not.toContain('continue-on-error')
  })

  it('joins Verify’s group on a base change, and on any other edit takes one of its own so it cancels nothing', () => {
    expect(baseChange).toContain(
      "group: ${{ github.event.changes.base && format('expense-tracker-verify-{0}', github.event.pull_request.number) || format('expense-tracker-edit-{0}', github.run_id) }}",
    )
    expect(baseChange).toContain('cancel-in-progress: true')
  })
})

describe('pr-screenshots.yml', () => {
  it('runs on a push, a reopen, and any edit, the base and the description included', () => {
    expect(pullRequestTypes(screenshots)).toEqual(['opened', 'synchronize', 'reopened', 'edited'])
  })

  it('has no condition, no step allowed to fail, and no concurrency group that could cancel a run', () => {
    expect(conditions(screenshots)).toEqual([])
    expect(code(screenshots)).not.toContain('continue-on-error')
    expect(code(screenshots)).not.toContain('concurrency')
  })

  it('checks the PR against the live tip of its base branch, with the history to find the merge-base', () => {
    expect(screenshots).toContain('fetch-depth: 0')
    expect(screenshots).toContain('BASE_REF: ${{ github.base_ref }}')
    expect(screenshots).toContain('run: git fetch origin "+refs/heads/$BASE_REF:refs/remotes/origin/$BASE_REF"')
    expect(runs(screenshots, 'check:pr-screenshots')).toEqual([
      'run: npm run check:pr-screenshots -- --base "origin/$BASE_REF" --pr ${{ github.event.pull_request.number }}',
    ])
  })

  it('is the only workflow that runs the check', () => {
    const runners = readdirSync(join(ROOT, '.github/workflows')).filter((file) =>
      code(read(file)).includes('check:pr-screenshots'),
    )
    expect(runners).toEqual(['pr-screenshots.yml'])
  })
})

describe('every workflow', () => {
  // The checkout of a pull_request event is the PR merged into its base as it is now, while base.sha is the base as it
  // was at the PR's last push or retarget; diffing against it blames the PR for whatever merged into the base since.
  it('diffs against the live base branch, never the base.sha stored on the event', () => {
    for (const file of readdirSync(join(ROOT, '.github/workflows'))) {
      expect(code(read(file)), file).not.toContain('pull_request.base.sha')
    }
  })
})
