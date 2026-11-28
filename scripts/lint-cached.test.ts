import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CACHE_LOCATION, lintArgs } from './lint-cached.mjs'

describe('lintArgs', () => {
  it('keeps a cache on a laptop', () => {
    expect(lintArgs({})).toEqual([
      '.',
      '--max-warnings',
      '0',
      '--cache',
      '--cache-strategy',
      'content',
      '--cache-location',
      CACHE_LOCATION,
    ])
  })

  it.each([{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }])('never uses the cache under %o', (env) => {
    expect(lintArgs(env)).toEqual(['.', '--max-warnings', '0'])
  })
})

// A checkout whose path has a space once made the script skip lint and exit 0.
describe('lint-cached.mjs run from a path with a space', () => {
  it.skipIf(process.platform === 'win32')('runs eslint and passes on its failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint cached '))
    try {
      copyFileSync(join(import.meta.dirname, 'lint-cached.mjs'), join(dir, 'lint-cached.mjs'))
      // A stand-in eslint that fails, so the test sees whether the script ran it at all.
      mkdirSync(join(dir, 'bin'))
      writeFileSync(join(dir, 'bin', 'eslint'), '#!/bin/sh\nexit 3\n')
      chmodSync(join(dir, 'bin', 'eslint'), 0o755)
      const run = spawnSync(process.execPath, [join(dir, 'lint-cached.mjs')], {
        cwd: dir,
        env: { ...process.env, PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}` },
      })
      expect(run.status).toBe(3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
