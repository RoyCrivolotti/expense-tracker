// @vitest-environment node
// Which part of the Goals browser workflow runs each check. A step its `if:` skips reads as passing on GitHub, so a
// condition that matches no part would drop the check with every job green, and one that matches two runs it twice.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const workflow = readFileSync(join(ROOT, '.github/workflows/verify-goals-browser.yml'), 'utf8').replace(
  /^ *#.*\n/gm,
  '',
)

const parts = Array.from(workflow.matchAll(/- \{ engine: (\w+), shard: (\d+), shards: (\d+) \}/g), (m) => ({
  engine: m[1] ?? '',
  shard: Number(m[2]),
  shards: Number(m[3]),
}))

const nameOf = (part: (typeof parts)[number]) => `${part.engine} ${part.shard}/${part.shards}`

/** What a step runs: the one line after `run:`, or every line of its block. */
function commandOf(step: string): string {
  const [, line = '', block = ''] = /^ *run: (.*)\n((?: {10}.*\n)*)/m.exec(`${step}\n`) ?? []
  return line === '|' ? block.replace(/^ {10}/gm, '').trim() : line
}

/** Each step that runs a script of ours, as its script, the whole of what it runs and its `if:`, or no condition. */
const steps = workflow
  .split(/\n {6}- /)
  .flatMap((step) => {
    const command = commandOf(step)
    const script = /node scripts\/([\w-]+)\.mjs/.exec(command)?.[1]
    const written = /^ *if: (.*)$/m.exec(step)?.[1] ?? 'true'
    // GitHub reads a condition the same with and without the `${{ }}` around it.
    return script ? [{ script, command, condition: written.replace(/^\$\{\{ (.*) \}\}$/, '$1') }] : []
  })
  .filter(({ script }) => script !== 'end-unstarted-run')

/** The branch each of the workflow's triggers runs on, as GitHub gives it to a condition. */
const REFS = {
  pull_request: 'refs/pull/1/merge',
  push: 'refs/heads/main',
  workflow_dispatch: 'refs/heads/main',
}

const EVENTS = ['pull_request', 'push', 'workflow_dispatch'] as const

/**
 * The parts whose jobs run a step, for one of the workflow's triggers. GitHub's operators here read the same in
 * JavaScript. Of `github`, only what is given here can be read: a condition on anything else needs it added.
 */
const partsRunning = (
  condition: string,
  event: (typeof EVENTS)[number],
) =>
  parts
    .filter((matrix) =>
      runInNewContext(condition, {
        matrix,
        github: { event_name: event, ref: REFS[event] },
        cancelled: () => false,
      }),
    )
    .map(nameOf)

const EVERY_RUN = [
  ['verify-goals-desktop', parts.map(nameOf)],
  ['verify-app-header', ['chromium 1/4']],
  ['verify-goals-mobile-tabs', ['chromium 2/4']],
  ['verify-sheet-popups', ['chromium 1/4', 'webkit 2/2']],
  ['verify-tap-strips', ['chromium 4/4', 'webkit 1/2']],
  ['verify-logo-press', ['chromium 4/4', 'webkit 1/2']],
  ['verify-chart-tooltip-rows', ['chromium 3/4', 'webkit 1/2']],
  ['verify-line-chips', ['chromium 3/4', 'webkit 1/2']],
  ['verify-year-list', ['chromium 3/4', 'webkit 1/2']],
  ['verify-chart-gestures', ['chromium 1/4', 'webkit 1/2']],
  ['verify-fixed-column', ['chromium 4/4', 'webkit 1/2']],
  ['verify-fit', ['chromium 2/4', 'webkit 2/2']],
]

describe('verify-goals-browser.yml', () => {
  it.each(EVENTS)(
    'on %s runs each check in the parts it is written down for, and the page’s own sections in every part',
    (event) => {
      const ran = steps.map(({ script, condition }) => [script, partsRunning(condition, event)])
      expect(ran.filter(([script]) => script !== 'check-fit-baseline')).toEqual(EVERY_RUN)
      // The baseline is compared with the base branch, which only a pull request has.
      expect(ran.filter(([script]) => script === 'check-fit-baseline')).toEqual([
        ['check-fit-baseline', event === 'pull_request' ? ['chromium 2/4'] : []],
      ])
    },
  )

  it('lets a failing check fail its step: nothing in the command comes after the script or answers for it', () => {
    expect(steps.map(({ command }) => command)).toEqual(
      steps.map(({ script }) =>
        script === 'check-fit-baseline'
          ? 'git fetch --no-tags --depth=1 origin "${{ github.base_ref }}"\nnode scripts/check-fit-baseline.mjs --base FETCH_HEAD'
          : `node scripts/${script}.mjs`,
      ),
    )
  })

  it('has no continue-on-error, which would show a failed check as passed', () => {
    expect(workflow).not.toContain('continue-on-error')
  })

  it('has every part of both engines, so that the parts named above exist', () => {
    expect(parts.map(nameOf)).toEqual([
      'chromium 1/4',
      'chromium 2/4',
      'chromium 3/4',
      'chromium 4/4',
      'webkit 1/2',
      'webkit 2/2',
    ])
  })
})
