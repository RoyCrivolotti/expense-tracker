import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isolatedGit, isolatedGitEnv } from './isolatedGit.ts'

const dirs: string[] = []
const tmp = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'isolated-git-')))
  dirs.push(dir)
  return dir
}

/** Plain git for setup and for reading the outer repository, whatever the suite itself was started under. */
const plain = (
  cwd: string,
  ...args: string[]
) => {
  // An identity of its own, different from the helper's, so a change to the outer repository would show.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Outer',
    GIT_AUTHOR_EMAIL: 'o@example.com',
    GIT_COMMITTER_NAME: 'Outer',
    GIT_COMMITTER_EMAIL: 'o@example.com',
  }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  return execFileSync('git', args, { cwd, encoding: 'utf8', env }).trim()
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('git run from a test while a parent git process exports GIT_DIR', () => {
  /** An outer repository standing in for the real one, with the variables a `git rebase -x` or a hook would export. */
  function outer() {
    const dir = tmp()
    plain(dir, 'init', '-q', '-b', 'main')
    plain(dir, 'commit', '-q', '--allow-empty', '-m', 'outer')
    vi.stubEnv('GIT_DIR', path.join(dir, '.git'))
    vi.stubEnv('GIT_WORK_TREE', dir)
    vi.stubEnv('GIT_INDEX_FILE', path.join(dir, '.git', 'index'))
    const snapshot = () => ({
      config: plain(dir, 'config', '--local', '--list'),
      refs: plain(dir, 'for-each-ref'),
      head: plain(dir, 'rev-parse', 'HEAD'),
    })
    return { snapshot }
  }

  it('leaves the outer repository untouched and commits in its own folder', () => {
    const { snapshot } = outer()
    const before = snapshot()
    const inner = tmp()
    isolatedGit(inner, 'init', '-q', '-b', 'main')
    writeFileSync(path.join(inner, 'a.txt'), 'a\n')
    isolatedGit(inner, 'add', '-A')
    isolatedGit(inner, 'commit', '-q', '-m', 'inner')
    expect(snapshot()).toEqual(before)
    expect(isolatedGit(inner, 'log', '-1', '--format=%an <%ae>')).toBe('t <t@example.com>')
    expect(isolatedGit(inner, 'rev-parse', '--show-toplevel')).toBe(inner)
  })

  it('writes the test identity to no config file', () => {
    const inner = tmp()
    isolatedGit(inner, 'init', '-q', '-b', 'main')
    writeFileSync(path.join(inner, 'a.txt'), 'a\n')
    isolatedGit(inner, 'add', '-A')
    isolatedGit(inner, 'commit', '-q', '-m', 'inner')
    expect(plain(inner, 'config', '--local', '--list')).not.toContain('user.')
    // The commit above only works because the identity comes from the environment.
    expect(isolatedGit(inner, 'log', '-1', '--format=%an')).toBe('t')
  })

  it('removes every variable git lists as redirecting it, and the paired config entries', () => {
    outer()
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', 'core.bare')
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'true')
    const env = isolatedGitEnv()
    for (const name of [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_CONFIG_COUNT',
      'GIT_CONFIG_KEY_0',
      'GIT_CONFIG_VALUE_0',
    ])
      expect(env[name]).toBeUndefined()
  })
})
