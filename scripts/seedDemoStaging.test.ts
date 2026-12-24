// @vitest-environment node
// scripts/seed-demo-staging.mjs run from a copy in an empty folder, whose PATH holds only a stand-in for `npx` that writes
// down what it was asked and fails. No wrangler can be reached, so nothing is written anywhere.
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = join(import.meta.dirname, 'seed-demo-staging.mjs')

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** Runs the copy with `env` alone, and `config/dev.json` beside it when given. Returns its exit code and the stand-in's calls. */
function seed(
  env: Record<string, string>,
  devConfig?: object,
): { status: number | null; calls: string[]; stderr: string } {
  const root = mkdtempSync(join(tmpdir(), 'seed-demo-'))
  folders.push(root)
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'bin'))
  copyFileSync(SCRIPT, join(root, 'scripts', 'seed-demo-staging.mjs'))
  if (devConfig) {
    mkdirSync(join(root, 'config'))
    writeFileSync(join(root, 'config', 'dev.json'), JSON.stringify(devConfig))
  }
  const log = join(root, 'npx.log')
  const npx = join(root, 'bin', 'npx')
  writeFileSync(npx, `#!/bin/sh\necho "$*" >> '${log}'\nexit 1\n`)
  chmodSync(npx, 0o755)
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'seed-demo-staging.mjs')], {
    cwd: root,
    env: { PATH: join(root, 'bin'), ...env },
    encoding: 'utf8',
  })
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  return { status: run.status, calls, stderr: run.stderr }
}

describe('the demo seed', () => {
  it.each([
    ['no address at all', {}],
    ['an empty DEMO_EMAIL', { DEMO_EMAIL: '' }],
    ['a blank DEMO_EMAIL', { DEMO_EMAIL: '   ' }],
    ['a DEMO_EMAIL that is not an address', { DEMO_EMAIL: 'demo.example.com' }],
    ['two at signs', { DEMO_EMAIL: 'demo@one@example.com' }],
  ])('stops before any wrangler call with %s', (_, env) => {
    const { status, calls, stderr } = seed(env)

    expect(status).toBe(2)
    expect(calls).toEqual([])
    expect(stderr).toContain('Nothing was written.')
  })

  it('stops when config/dev.json has no demo address, and an empty DEMO_EMAIL beats one it has', () => {
    expect(seed({}, { databaseId: 'id' })).toMatchObject({ status: 2, calls: [] })
    expect(seed({ DEMO_EMAIL: '' }, { demoEmail: 'demo@example.com' })).toMatchObject({ status: 2, calls: [] })
  })

  it.each([
    ['DEMO_EMAIL', { DEMO_EMAIL: ' Demo@Example.com ' }, undefined],
    ['config/dev.json', {}, { demoEmail: 'demo@example.com' }],
  ])('goes on to its first wrangler call with an address from %s', (_, env, devConfig) => {
    const { status, calls } = seed(env, devConfig)

    expect(status).not.toBe(2)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(
      /^wrangler d1 execute roy-expenses-dev --remote --command INSERT OR IGNORE INTO allowed_users/,
    )
    expect(calls[0]).toContain("'demo@example.com'")
  })
})
