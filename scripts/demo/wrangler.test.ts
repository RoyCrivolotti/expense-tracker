// @vitest-environment node
/** A wrangler failure is passed on with the owner's email taken out, since a failed insert can quote it. */
import { describe, expect, it } from 'vitest'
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
})
