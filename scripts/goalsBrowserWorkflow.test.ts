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

/** Each step that runs a script of ours, as its script and its `if:`, or no condition. */
const steps = workflow
  .split(/\n {6}- /)
  .flatMap((step) => {
    const script = /node scripts\/([\w-]+)\.mjs/.exec(step)?.[1]
    return script ? [{ script, condition: /^ *if: \$\{\{ (.+) \}\}$/m.exec(step)?.[1] ?? 'true' }] : []
  })
  .filter(({ script }) => script !== 'end-unstarted-run')

/** The parts of a pull request's run whose jobs run a step. GitHub's operators here read the same in JavaScript. */
const partsRunning = (condition: string) =>
  parts
    .filter((matrix) =>
      runInNewContext(condition, { matrix, github: { event_name: 'pull_request' }, cancelled: () => false }),
    )
    .map(nameOf)

describe('verify-goals-browser.yml', () => {
  it('runs each check in the parts it is written down for, and the page’s own sections in every part', () => {
    expect(steps.map(({ script, condition }) => [script, partsRunning(condition)])).toEqual([
      ['verify-goals-desktop', parts.map(nameOf)],
      ['verify-app-header', ['chromium 1/4']],
      ['verify-goals-mobile-tabs', ['chromium 2/4']],
      ['verify-sheet-popups', ['chromium 1/4', 'webkit 2/2']],
      ['verify-logo-press', ['chromium 4/4', 'webkit 1/2']],
      ['verify-chart-tooltip-rows', ['chromium 3/4', 'webkit 1/2']],
      ['verify-line-chips', ['chromium 3/4', 'webkit 1/2']],
      ['verify-chart-gestures', ['chromium 1/4', 'webkit 1/2']],
      ['verify-fixed-column', ['chromium 4/4', 'webkit 1/2']],
      ['check-fit-baseline', ['chromium 2/4']],
      ['verify-fit', ['chromium 2/4', 'webkit 2/2']],
    ])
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
