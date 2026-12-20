// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runJobs } from './runJobs'

afterEach(() => vi.restoreAllMocks())

describe('runJobs', () => {
  const says = (line: string) => vi.fn(() => Promise.resolve(line))
  const fails = (error: Error) => vi.fn(() => Promise.reject(error))

  it('runs each job after the one before and logs its line', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await runJobs([says('one'), says('two')])
    expect(warn.mock.calls).toEqual([['one'], ['two']])
  })

  it('runs the rest after one that failed, and then fails with it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const broken = new Error('no backup today')
    await expect(runJobs([fails(broken), says('two')])).rejects.toBe(broken)
    expect(warn.mock.calls).toEqual([['two']])
  })

  it('fails with the first of two failures and logs the other', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const [first, second] = [new Error('no backup today'), new Error('no clean-up either')]
    await expect(runJobs([fails(first), fails(second)])).rejects.toBe(first)
    expect(error.mock.calls).toEqual([[second]])
  })
})
