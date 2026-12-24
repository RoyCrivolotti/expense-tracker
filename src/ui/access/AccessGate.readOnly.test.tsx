/**
 * An account that may not write, on a host of the app's own sign-in: the app is read-only with its data live, says why on
 * the Dashboard, and keeps its copy. The old address, whose answer says nothing of it, stays writable and says nothing.
 */
import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { req } from '#src/data/apiClient.ts'
import { appSource } from '#src/testing/appSource.ts'
import {
  ANA,
  NOT_ENTITLED,
  OWNER,
  accessAnswer,
  canAdd,
  down,
  json,
  ledgerOf,
  mark,
  openGate,
  pass,
  savedKeys,
  sessionAnswer,
  setOnline,
  shows,
  installServer,
} from '#src/testing/gateHarness.tsx'

/** The free month ended on 20 January 2027, and nothing was bought. */
const MONTH_OVER = {
  entitlement: {
    state: 'free_month_over',
    entitled: false,
    until: '2027-01-20T10:00:00.000Z',
    renews: false,
    productId: null,
    removeAfter: '2027-04-20T10:00:00.000Z',
  },
}
const OVER_CARD = 'Your free month ended on 20 January 2027'
const CANT_CHECK = 'Keel can’t check your subscription right now'
/** Anything any of the subscription's words would say, on any tab. */
const ANY_WORD =
  /free month|your subscription|read-only|have a subscription|can’t check|keeps your ledger|couldn’t take your payment|^Subscribe$/i

const server = installServer()
const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))

/** Ana signs in and the app opens on her ledger, live. */
async function anaOpens() {
  const source = appSource(ledgerOf(ANA))
  openGate(source)
  await pass()
  expect(shows(mark(ANA))).toBe(true)
  return source
}

describe('an account that may not write', () => {
  it.each([
    ['is not entitled', MONTH_OVER, OVER_CARD],
    ['has no free month and no subscription', NOT_ENTITLED, 'You don’t have a subscription'],
    ['has no entitlement in the answer', { entitlement: undefined }, CANT_CHECK],
    ['has one that says something other than true', { entitlement: { entitled: 'yes' } }, CANT_CHECK],
  ])('is read-only when it %s, with its data live and kept', async (_, extra, card) => {
    server.status = sessionAnswer(ANA, extra)
    await anaOpens()
    expect(shows(card)).toBe(true)
    // Still there to press: it brings up the plans (`gateWrites.ts`).
    expect(canAdd()).toBe(true)
    expect(shows('Showing saved data')).toBe(false)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it('becomes read-only where it is when a write is answered 402, with no reload and the copy kept', async () => {
    const source = await anaOpens()
    const before = screen.getByText('Recent activity')
    const reads = source.calls.length
    expect(shows(ANY_WORD)).toBe(false)

    // The month ended while the app was open: the refusal is the first it hears of it, and it asks the server why.
    server.status = sessionAnswer(ANA, MONTH_OVER)
    server.other = () =>
      Promise.resolve(json({ error: 'A subscription is needed', code: 'subscription_required' }, 402))
    await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    await pass()
    expect(shows(OVER_CARD)).toBe(true)
    // Still there to press: it brings up the plans (`gateWrites.ts`).
    expect(canAdd()).toBe(true)
    expect(screen.getByText('Recent activity')).toBe(before)
    expect(source.calls).toHaveLength(reads)
    expect(savedKeys(server)).toEqual([`ledger:${ANA}`])
  })

  it.each([
    ['fails', down],
    ['is refused too', () => Promise.resolve(json({ error: 'A subscription is needed' }, 402))],
  ])('says Keel cannot check, with Try again, when asking why after a 402 %s', async (_, answer) => {
    await anaOpens()
    server.status = answer
    server.other = () =>
      Promise.resolve(json({ error: 'A subscription is needed', code: 'subscription_required' }, 402))
    await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    await pass(500)
    expect(shows(CANT_CHECK)).toBe(false)
    await pass(1500)
    expect(shows(CANT_CHECK)).toBe(true)
    server.status = sessionAnswer(ANA, MONTH_OVER)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await pass(500)
    expect(shows(OVER_CARD)).toBe(true)
  })

  it('can write again once a refresh finds that it may', async () => {
    server.status = sessionAnswer(ANA, MONTH_OVER)
    await anaOpens()
    server.status = sessionAnswer(ANA)
    refresh()
    await pass(1000)
    expect(shows(ANY_WORD)).toBe(false)
    expect(canAdd()).toBe(true)
  })

  it('says only that it is offline while it is, with nothing to press that would change anything', async () => {
    server.status = sessionAnswer(ANA, MONTH_OVER)
    await anaOpens()
    setOnline(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    await pass()
    expect(shows("You're offline")).toBe(true)
    expect(shows(OVER_CARD)).toBe(false)
    expect(canAdd()).toBe(false)
  })
})

describe('the old address', () => {
  it('stays writable: its answer has no `via` and no entitlement', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    expect(canAdd()).toBe(true)
    expect(shows(ANY_WORD)).toBe(false)
  })

  it.each(['dashboard', 'transactions'])(
    'says nothing of a subscription on %s, whatever its answer were to say',
    async (tab) => {
      server.status = () =>
        Promise.resolve(json({ status: 'allowed', email: OWNER, ...MONTH_OVER, freeMonth: { state: 'over' } }))
      openGate(appSource(ledgerOf(OWNER)))
      await pass()
      if (tab === 'transactions') fireEvent.click(screen.getByRole('button', { name: 'Transactions' }))
      await pass()
      expect(canAdd()).toBe(true)
      expect(shows(ANY_WORD)).toBe(false)
    },
  )

  it('stays writable through a 402, which nothing there sends', async () => {
    server.status = accessAnswer(OWNER)
    openGate(appSource(ledgerOf(OWNER)))
    await pass()
    server.other = () => Promise.resolve(json({ error: 'no' }, 402))
    await expect(req('/api/expenses/transactions', { method: 'POST' })).rejects.toThrow()
    await pass()
    expect(canAdd()).toBe(true)
    expect(shows(ANY_WORD)).toBe(false)
  })
})
