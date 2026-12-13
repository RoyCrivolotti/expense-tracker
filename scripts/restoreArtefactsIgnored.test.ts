// @vitest-environment node
// The restore steps write people's addresses, sign-in ids and ledgers into the checkout of a public repo. Every path
// docs/BACKUPS.md has the operator write has to be ignored by git, so that adding everything cannot publish it.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const doc = readFileSync(join(ROOT, 'docs', 'BACKUPS.md'), 'utf8')

const filled = (path: string): string => path.replace(/<[^>]*>/g, 'x').replace(/[`.,;]+$/, '')

/** What the commands in the doc write (`--out`, `--file` of a download) or read from the checkout, and `backup/` paths. */
function written(): string[] {
  const named = [...doc.matchAll(/--(?:out|file|dir)[ =]([^\s`]+)/g)].map((m) => filled(m[1]))
  const downloads = [...doc.matchAll(/\bbackup\/[^\s`'")]+/g)].map((m) => filled(m[0]))
  const paths = new Set([...named, ...downloads].map((path) => (path === 'backup' ? 'backup/x.json' : path)))
  return [...paths]
}

function ignored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '--no-index', '-q', path], { cwd: ROOT })
    return true
  } catch {
    return false
  }
}

describe('the files a restore writes', () => {
  it('are all ignored by git', () => {
    const paths = written()

    expect(paths).toEqual(expect.arrayContaining(['restore.sql', 'who.sql', 'backup/x.json']))
    expect(paths.filter((path) => !ignored(path))).toEqual([])
  })

  it('leave the migrations tracked', () => {
    expect(ignored('migrations/0001_init.sql')).toBe(false)
  })
})
