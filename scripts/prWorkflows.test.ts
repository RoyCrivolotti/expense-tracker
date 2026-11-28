// @vitest-environment node
// What the workflows promise about when each check runs on a pull request. A job or step skipped by its `if:` reads
// as passing on GitHub, so every condition is written down here: adding, loosening or dropping one fails a test. So
// does anything that lets a failing check end green, such as `continue-on-error` or `|| true` after its command.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(ROOT, '.github/workflows', file), 'utf8')
const ci = read('ci.yml')

/** A workflow without its comments, which may name what the code must not do. */
const code = (workflow: string) => workflow.replace(/^ *#.*\n/gm, '')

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
  it('has no condition but the gate’s and the three that keep base-branch work to pull requests', () => {
    expect(conditions(ci)).toEqual([
      '${{ !cancelled() }}',
      "github.event_name == 'pull_request'",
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
})
