import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewInstallmentPlan, NewTransaction } from './dataSource'
import { askOnce, MaybeSavedError, untilAnswered } from './addOnce'
import { ApiError, SignInWantedError } from './apiClient'
import { transactionRoutes } from './apiLedgerRoutes'
import { planningRoutes } from './apiPlanningRoutes'
import { forgetAdd, submitRecommendation, unansweredAdd } from './recommendationsApi'

const dropped = () => new TypeError('Failed to fetch')
const row: NewTransaction = {
  date: '2026-03-02',
  budgetMonth: '2026-03',
  description: 'Coffee',
  accountId: 3,
  categoryId: 4,
  type: 'expense',
  amountCents: 1250,
  cancelled: false,
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** What `sending` came to, once every wait in it is over. */
async function outcome<T>(sending: Promise<T>): Promise<T | Error> {
  const ended = sending.catch((error: unknown) => error as Error)
  await vi.runAllTimersAsync()
  return ended
}

/** Sends that end one after the other as `ends` says: an error to fail with, or anything else to answer. */
const sender = (...ends: unknown[]) => {
  const send = vi.fn()
  for (const end of ends) {
    if (end instanceof Error) send.mockRejectedValueOnce(end)
    else send.mockResolvedValueOnce(end)
  }
  return send as unknown as () => Promise<unknown>
}

describe('sending until something answers', () => {
  const KEY = 'key-of-this-press'
  // What a key has come to outlives a test, as it does a press.
  beforeEach(() => askOnce(KEY, () => Promise.resolve()))

  it('sends once when it is answered, and up to twice more when it is not', async () => {
    for (const lost of [0, 1, 2]) {
      const send = sender(...Array.from({ length: lost }, dropped), 'saved')
      expect(await outcome(untilAnswered(KEY, send))).toBe('saved')
      expect(send).toHaveBeenCalledTimes(lost + 1)
    }
  })

  it('waits a second and then three before it sends again', async () => {
    const send = sender(dropped(), new ApiError('Something went wrong', 500), 'saved')
    const sending = untilAnswered(KEY, send)
    for (const [wait, sent] of [
      [999, 1],
      [1, 2],
      [2_999, 2],
      [1, 3],
    ] as const) {
      await vi.advanceTimersByTimeAsync(wait)
      expect(send).toHaveBeenCalledTimes(sent)
    }
    expect(await sending).toBe('saved')
  })

  it('says that it may be saved when three got no answer', async () => {
    const send = sender(dropped(), dropped(), dropped(), 'never asked')
    const error = await outcome(untilAnswered(KEY, send))
    expect(error).toBeInstanceOf(MaybeSavedError)
    expect((error as Error).cause).toEqual(dropped())
    expect(send).toHaveBeenCalledTimes(3)
  })

  it.each([
    new ApiError('A bad amount', 400),
    new ApiError('Not saved', 402),
    new ApiError('No room', 409),
    new SignInWantedError(),
  ])('passes a refusal on as it is and sends nothing more: $message', async (refusal) => {
    const send = sender(refusal, 'never asked')
    expect(await outcome(untilAnswered(KEY, send))).toBe(refusal)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('takes a refusal of the request itself for what became of the sending before it', async () => {
    const refusal = new ApiError('That month is full', 409)
    expect(await outcome(untilAnswered(KEY, sender(dropped(), refusal)))).toBe(refusal)
  })

  it.each([new SignInWantedError(), ...[401, 402, 403, 429].map((status) => new ApiError('Not now', status))])(
    'but not one that comes before the request is looked at (%#)',
    async (refusal) => {
      const send = sender(dropped(), refusal, 'never asked')
      expect(await outcome(untilAnswered(KEY, send))).toBeInstanceOf(MaybeSavedError)
      expect(send).toHaveBeenCalledTimes(2)
    },
  )

  // The press before this one got no answer, and this one is turned away before the server looks the key up.
  it.each([new SignInWantedError(), ...[401, 402, 403, 429].map((status) => new ApiError('Not now', status))])(
    'keeps the doubt of an earlier press when the next one is turned away (%#)',
    async (refusal) => {
      await outcome(untilAnswered(KEY, sender(dropped(), dropped(), dropped())))
      const send = sender(refusal, 'never asked')
      expect(await outcome(untilAnswered(KEY, send))).toBeInstanceOf(MaybeSavedError)
      expect(send).toHaveBeenCalledTimes(1)
      expect(await outcome(untilAnswered(KEY, sender('saved')))).toBe('saved')
      expect(await outcome(untilAnswered(KEY, sender(refusal)))).toBe(refusal)
    },
  )

  it('and lets a refusal that looked the key up settle it', async () => {
    await outcome(untilAnswered(KEY, sender(dropped(), dropped(), dropped())))
    const refusal = new ApiError('That month is full', 409)
    expect(await outcome(untilAnswered(KEY, sender(refusal)))).toBe(refusal)
  })
})

describe('the requests that add money', () => {
  const plan: NewInstallmentPlan = {
    description: 'Sofa',
    totalCount: 6,
    amountCents: 4321,
    accountId: 3,
    categoryId: 4,
    type: 'expense',
    anchorBudgetMonth: '2026-03',
    startInstallmentIndex: 2,
    active: true,
  }
  const ID = '0b0c0d0e-1111-4222-8333-444455556666'
  const answers = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 201, headers: { 'content-type': 'application/json' } })

  /** The key of each request that went out, when every other one is dropped. */
  function network(body: unknown) {
    const keys: (string | null)[] = []
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      keys.push(new Headers(init.headers).get('idempotency-key'))
      return keys.length % 2 ? Promise.reject(dropped()) : Promise.resolve(answers(body))
    })
    return keys
  }

  it.each([
    ['one', { id: 1 }, (key?: string): Promise<unknown> => transactionRoutes.createTransaction(row, key)],
    [
      'several',
      { transactions: [{ id: 1 }] },
      (key?: string): Promise<unknown> => transactionRoutes.createTransactions([row, row], key),
    ],
    ['a plan', { id: 1 }, (key?: string): Promise<unknown> => planningRoutes.createInstallmentPlan(plan, key)],
    [
      'a payment with its plan',
      { transaction: { id: 1 }, plan: { id: 1 } },
      (key?: string): Promise<unknown> => planningRoutes.createTransactionWithPlan({ payment: row, plan }, key),
    ],
    [
      'a plan for a saved payment',
      { transaction: { id: 1 }, plan: { id: 1 } },
      (key?: string): Promise<unknown> =>
        planningRoutes.addPlanToTransaction(1, { payment: row, plan, seenPlanId: null }, key),
    ],
  ])('send %s again with the key it had, the form\u2019s own or one for this call', async (_, body, add) => {
    const keys = network(body)
    await outcome(add('key-of-this-press'))
    await outcome(add())
    await outcome(add())
    expect(keys.slice(0, 2)).toEqual(['key-of-this-press', 'key-of-this-press'])
    expect(keys[2]).toMatch(/^[0-9a-f]{32}$/)
    expect(keys[3]).toBe(keys[2])
    expect(keys[4]).not.toBe(keys[2])
  })

  it('send a captured payment again as it was, with the key it had, until it is known how it ended', async () => {
    const sent: { key: string | null; body: unknown }[] = []
    let online = false
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      sent.push({ key: new Headers(init.headers).get('idempotency-key'), body: init.body })
      return online ? Promise.resolve(answers({ id: 1 })) : Promise.reject(dropped())
    })
    expect(await outcome(submitRecommendation(ID, row))).toBeInstanceOf(MaybeSavedError)
    expect(unansweredAdd(ID)).toBe(row)
    online = true
    // Another form for it, with something else in it, does not make another request of it.
    await outcome(submitRecommendation(ID, { ...row, description: 'Lunch' }))
    expect(sent).toHaveLength(4)
    expect(new Set(sent.map((s) => JSON.stringify(s))).size).toBe(1)
    expect(unansweredAdd(ID)).toBeUndefined()
    await outcome(submitRecommendation(ID, row))
    expect(sent[4]!.key).not.toBe(sent[0]!.key)
  })

  it('and forget a captured payment that was refused, or taken off the list', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{"error":"No room"}', { status: 409 })))
    expect(await outcome(submitRecommendation(ID, row))).toMatchObject({ message: 'No room' })
    expect(unansweredAdd(ID)).toBeUndefined()
    vi.stubGlobal('fetch', () => Promise.reject(dropped()))
    await outcome(submitRecommendation(ID, row))
    forgetAdd(ID)
    expect(unansweredAdd(ID)).toBeUndefined()
  })
})
