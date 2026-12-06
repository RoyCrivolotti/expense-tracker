import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCESS_ANSWER_MS, LEDGER_ANSWER_MS, within } from './answerLimits'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('within', () => {
  it('is the promise’s value when it settles in time, and leaves no timer behind', async () => {
    await expect(within(Promise.resolve('copy'), 1000, null)).resolves.toBe('copy')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is the fallback once the time has passed, and not a moment before', async () => {
    const seen: Array<string | null> = []
    void within(new Promise<string>(() => undefined), 1000, null).then((value) => seen.push(value))
    await vi.advanceTimersByTimeAsync(999)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toEqual([null])
  })

  it('fails as the promise does', async () => {
    await expect(within(Promise.reject(new Error('refused')), 1000, null)).rejects.toThrow('refused')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the limits of the start', () => {
  // A limit shorter than a poor connection's answer would show the "can't reach" screens to people whose server is
  // only slow, and one much longer would hold a launch on a dead connection past what anyone waits for.
  it('gives the server a few seconds, and the ledger longer than the one small request', () => {
    expect(ACCESS_ANSWER_MS).toBeGreaterThanOrEqual(3000)
    expect(LEDGER_ANSWER_MS).toBeGreaterThan(ACCESS_ANSWER_MS)
    expect(ACCESS_ANSWER_MS + LEDGER_ANSWER_MS).toBeLessThanOrEqual(15_000)
  })
})
