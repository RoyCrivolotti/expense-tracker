// @vitest-environment node
// The restore command itself: what it refuses before it writes a file. An invented ledger in a temporary folder.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { syntheticLedger } from '#src/testing/syntheticLedger.ts'

const ROOT = join(import.meta.dirname, '..')
const SLOW = 120_000
let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'restore-cli-'))
  mkdirSync(join(dir, 'u2'))
  writeFileSync(
    join(dir, 'u2', '2026-01-02.json'),
    JSON.stringify(syntheticLedger({ months: 1, perMonth: 2, seed: 1 })),
  )
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Numbered, not named after the arguments: some file systems ignore case. */
let written = 0

function restore(...more: string[]): { failed: boolean; said: string; out: string } {
  const out = join(dir, `out-${(written += 1)}.sql`)
  const args = ['scripts/restore-backup.ts', '--dir', dir, '--owner', 'u2', '--date', '2026-01-02', '--out', out]
  try {
    execFileSync(join(ROOT, 'node_modules', '.bin', 'tsx'), [...args, ...more], { cwd: ROOT, stdio: 'pipe' })
    return { failed: false, said: '', out }
  } catch (error) {
    return { failed: true, said: String((error as { stderr: Buffer }).stderr), out }
  }
}

describe('npm run restore:backup', () => {
  it(
    'writes a file for --as with a person’s number, its checks first',
    () => {
      const result = restore('--as', 'u7')

      expect(result.failed).toBe(false)
      const statements = readFileSync(result.out, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('INSERT'))
      expect(statements[0]).toContain('FROM users WHERE id = 7')
    },
    SLOW,
  )

  it.each([
    [['--as', 'u07'], 'u<number>'],
    [['--as', 'U7'], 'u<number>'],
    [['--as', 'sam@example.com'], 'u<number>'],
    [['--as'], 'Give --as'],
  ])(
    'writes nothing for %j',
    (args, message) => {
      const result = restore(...args)

      expect(result.failed).toBe(true)
      expect(result.said).toContain(message)
      expect(existsSync(result.out)).toBe(false)
    },
    SLOW,
  )
})
