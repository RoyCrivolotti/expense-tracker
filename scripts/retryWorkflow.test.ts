// @vitest-environment node
// What .github/workflows/retry-unstarted-jobs.yml promises: whom it watches, what it may do, and that the gates it
// protects are unchanged.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WATCHED } from './retry-unstarted-jobs.mjs'

const ROOT = join(import.meta.dirname, '..')
const workflow = (file: string) => readFileSync(join(ROOT, '.github/workflows', file), 'utf8')
const code = (text: string) => text.replace(/^ *#.*\n/gm, '')

describe('retry-unstarted-jobs.yml', () => {
  const retry = workflow('retry-unstarted-jobs.yml')

  it('listens to the three browser workflows, named as the script and the workflows name them', () => {
    const listed = /workflows:\n((?: {6}- .+\n)+)/.exec(code(retry))?.[1] ?? ''
    expect(
      listed
        .split('\n')
        .filter(Boolean)
        .map((line) => line.replace(/^ *- /, '')),
    ).toEqual(WATCHED)
    for (const file of ['verify-goals-browser.yml', 'verify-review-browser.yml', 'verify-offline-start.yml']) {
      expect(
        WATCHED.some((name) => workflow(file).startsWith(`name: ${name}\n`)),
        file,
      ).toBe(true)
    }
  })

  it('leaves nothing but every engine passing to turn a gate green, and lets a gate end the run when a job never started', () => {
    for (const [file, job] of [
      ['verify-goals-browser.yml', 'goals-browser'],
      ['verify-review-browser.yml', 'review-browser'],
      ['verify-offline-start.yml', 'offline-start'],
    ]) {
      const text = code(workflow(file))
      const gate = text.slice(text.indexOf(`\n  ${job}-gate:\n`))
      // Not `always()`: a run a newer push replaced is cancelled whole, and its gate with it, not failed.
      expect(gate, file).toContain('\n    if: ${{ !cancelled() }}\n')
      // Only the gate may cancel, and only where no job failed.
      expect(text.match(/actions: write/g), file).toHaveLength(1)
      expect(gate, file).toContain('\n      actions: write')
      expect(gate.match(/^ +if: .+$/gm)?.slice(1), file).toEqual([
        `        if: needs.${job}.result == 'cancelled'`,
        `        if: needs.${job}.result == 'cancelled'`,
      ])
      expect(gate, file).toContain('run: node scripts/end-unstarted-run.mjs\n')
      expect(text, file).toMatch(new RegExp(`\\[ "\\$\\{\\{ needs\\.${job}\\.result \\}\\}" = success \\]`))
      expect(text, file).not.toContain('continue-on-error')
    }
  })

  it('has no job on a Mac to wait for', () => {
    for (const file of ['verify-goals-browser.yml', 'verify-review-browser.yml', 'verify-offline-start.yml']) {
      expect(code(workflow(file)).match(/runs-on: .+/g), file).toEqual([
        'runs-on: ubuntu-latest',
        'runs-on: ubuntu-latest',
      ])
    }
  })

  it('asks for actions: write and nothing else', () => {
    expect(retry).toMatch(/^permissions:\n {2}actions: write\n\n/m)
    expect(code(retry).match(/^ *\w[\w-]*: (?:read|write|none)$/gm)).toEqual(['  actions: write'])
  })

  it('checks out the default branch only, and takes only the run’s id from the event', () => {
    const body = code(retry)
    expect(body).toContain('ref: main')
    expect(body).toContain('persist-credentials: false')
    const reads = body.match(/\$\{\{ ?github\.event[^}]*\}\}/g)
    expect(new Set(reads)).toEqual(new Set(['${{ github.event.workflow_run.id }}']))
    expect(body).toMatch(/if: github\.event\.workflow_run\.conclusion != 'success'/)
    expect(body).not.toMatch(/head_sha|head_branch|head_repository|pull_requests|display_title/)
  })

  it('runs one retry per triggering run at a time, queued behind the one running, not cancelling it', () => {
    expect(code(retry)).toMatch(
      /^concurrency:\n {2}group: retry-\$\{\{ github\.event\.workflow_run\.id \}\}\n {2}cancel-in-progress: false\n/m,
    )
  })

  it('pins its actions the way the other workflows do', () => {
    expect(code(retry).match(/uses: .+/g)).toEqual(['uses: actions/checkout@v5', 'uses: actions/setup-node@v5'])
  })
})
