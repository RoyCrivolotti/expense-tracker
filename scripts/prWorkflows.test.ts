// @vitest-environment node
// What the workflows promise about when each check runs on a pull request. A job or step skipped by its `if:` reads
// as passing on GitHub, so every condition is written down here: adding, loosening or dropping one fails a test.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(ROOT, '.github/workflows', file), 'utf8')
const ci = read('ci.yml')
const screenshots = read('pr-screenshots.yml')

/** A workflow without its comments, which may name what the code must not do. */
const code = (workflow: string) => workflow.replace(/^ *#.*\n/gm, '')

/** The activity types a workflow's `pull_request` trigger lists. */
function pullRequestTypes(workflow: string): string[] {
  const types = /\n {2}pull_request:\n {4}types: \[([^\]]*)\]\n/.exec(code(workflow))?.[1]
  expect(types, 'pull_request types').toBeDefined()
  return (types ?? '').split(',').map((type) => type.trim())
}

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
})

describe('pr-screenshots.yml', () => {
  it('runs on a push, a reopen, and any edit, the base and the description included', () => {
    expect(pullRequestTypes(screenshots)).toEqual(['opened', 'synchronize', 'reopened', 'edited'])
  })

  it('has no condition, and no concurrency group that could cancel a run', () => {
    expect(conditions(screenshots)).toEqual([])
    expect(code(screenshots)).not.toContain('concurrency')
  })

  it('checks the PR against the live tip of its base branch, with the history to find the merge-base', () => {
    expect(screenshots).toContain('fetch-depth: 0')
    expect(screenshots).toContain('BASE_REF: ${{ github.base_ref }}')
    expect(screenshots).toContain('run: git fetch origin "+refs/heads/$BASE_REF:refs/remotes/origin/$BASE_REF"')
    expect(screenshots).toContain(
      'run: npm run check:pr-screenshots -- --base "origin/$BASE_REF" --pr ${{ github.event.pull_request.number }}',
    )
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
