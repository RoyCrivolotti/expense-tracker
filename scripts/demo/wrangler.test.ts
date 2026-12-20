// @vitest-environment node
/** A wrangler failure is passed on with the owner's email taken out, since a failed insert can quote it. */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { wranglerRunner } from './wrangler'

describe('running wrangler', () => {
  it('passes on what wrangler says when it fails, with the owner taken out', () => {
    const owner = 'hidden-owner@example.com'
    const run = wranglerRunner({ local: true, secret: owner })
    let message = ''
    try {
      run(['d1', 'execute', 'nowhere', `--no-such-flag-${owner}`])
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toMatch(/^wrangler d1 execute nowhere failed/)
    expect(message).not.toContain(owner)
  }, 30_000)

  it('keeps no log file of what was read or sent, which wrangler does by itself', () => {
    const logs = mkdtempSync(join(tmpdir(), 'wrangler-logs-'))
    vi.stubEnv('WRANGLER_LOG_PATH', logs)
    try {
      const run = wranglerRunner({ local: true, secret: 'hidden-owner@example.com' })
      expect(() => run(['d1', 'execute', 'nowhere', '--no-such-flag'])).toThrow(/failed/)
      expect(readdirSync(logs)).toEqual([])
    } finally {
      vi.unstubAllEnvs()
      rmSync(logs, { recursive: true })
    }
  }, 30_000)
})
