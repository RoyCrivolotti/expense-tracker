// @vitest-environment jsdom
/**
 * A save that makes more than one request, pressed for without a subscription: the plans are asked for once, at its first
 * request, and once the person may write the rest go through as one save, however long the purchase took. The press is the
 * browser's (`navigator.userActivation`), which lasts about five seconds; Apple's screens can take longer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpenseActions } from '../actions'
import { gateWrites } from '../gateWrites'
import { answerPlansWith, mayWriteNow } from './plansAsk'

const PRESS_MS = 5000

let pressedUntil = 0
beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  pressedUntil = PRESS_MS
  Object.defineProperty(navigator, 'userActivation', {
    get: () => ({ isActive: Date.now() < pressedUntil }),
    configurable: true,
  })
})
afterEach(() => {
  answerPlansWith(null)
  vi.useRealTimers()
  Object.defineProperty(navigator, 'userActivation', { value: undefined, configurable: true })
})

/** The plans, answered yes after `ms`: a purchase, or "I've subscribed" in a browser. */
function plansTaking(ms: number) {
  const asked = vi.fn((_wanted: string) => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), ms)))
  answerPlansWith(asked)
  return asked
}

function source() {
  const sent: string[] = []
  const call = (name: string) =>
    vi.fn(() => {
      sent.push(name)
      return Promise.resolve()
    })
  const real = {
    updateTransaction: call('updateTransaction'),
    setTransactionLabels: call('setTransactionLabels'),
    createTransactions: call('createTransactions'),
    updateTransactions: call('updateTransactions'),
    addLabels: call('addLabels'),
  }
  return { sent, shown: gateWrites(real as unknown as ExpenseActions) }
}

/** Each save as the forms make it: one request after another, each awaited. */
const SAVES: [string, (shown: ExpenseActions) => Promise<unknown>, string[]][] = [
  [
    'a payment edited with a new label',
    async (shown) => {
      await shown.updateTransaction(1, {})
      await shown.setTransactionLabels(1, [2])
    },
    ['updateTransaction', 'setTransactionLabels'],
  ],
  [
    'an import of 250 rows, 100 at a time',
    async (shown) => {
      for (let part = 0; part < 3; part += 1) await shown.createTransactions([])
    },
    ['createTransactions', 'createTransactions', 'createTransactions'],
  ],
  [
    'a bulk edit with labels',
    async (shown) => {
      await shown.updateTransactions([1, 2], {})
      await shown.addLabels!([1, 2], [3])
    },
    ['updateTransactions', 'addLabels'],
  ],
]

describe.each([
  ['a fast purchase', 1000],
  ['a slow purchase, past the press', 6500],
])('%s', (_, purchaseMs) => {
  it.each(SAVES)('lets all of %s through, asking once', async (_name, save, requests) => {
    const asked = plansTaking(purchaseMs)
    const { sent, shown } = source()
    const saved = save(shown)
    await vi.advanceTimersByTimeAsync(purchaseMs)
    await expect(saved).resolves.toBeUndefined()
    expect(asked).toHaveBeenCalledOnce()
    expect(sent).toEqual(requests)
  })
})

describe('once the person may write', () => {
  it('stops letting changes through when the server says she may not, and asks again for a new press', async () => {
    const asked = plansTaking(0)
    const { shown } = source()
    const first = shown.updateTransaction(1, {})
    await vi.advanceTimersByTimeAsync(0)
    await first
    mayWriteNow(false)
    pressedUntil = 0
    await expect(shown.updateTransaction(1, {})).rejects.toThrow()
    expect(asked).toHaveBeenCalledOnce()
  })

  it('is forgotten when the subscription chunk goes', async () => {
    mayWriteNow(true)
    answerPlansWith(null)
    pressedUntil = 0
    const { sent, shown } = source()
    await expect(shown.updateTransaction(1, {})).rejects.toThrow()
    expect(sent).toEqual([])
  })
})
