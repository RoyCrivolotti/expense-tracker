// @vitest-environment jsdom
/** Settings, Account, Subscription: what it draws and what its one button does, with the edge of the page stood in for. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccessStatusResponse, Entitlement } from '#src/data/accessApi.ts'
import { SubscriptionSetting } from './SubscriptionSetting'

const edge = vi.hoisted(() => ({
  inTheApp: vi.fn(() => true),
  askForPlans: vi.fn(() => Promise.resolve(false)),
  status:
    vi.fn<() => Promise<Pick<AccessStatusResponse, 'mayWrite'> & Partial<Pick<AccessStatusResponse, 'entitlement'>>>>(),
  manageInApp: vi.fn(() => Promise.resolve({ outcome: 'managed' })),
  online: true,
}))
vi.mock('#src/native/keelChannel.ts', () => ({ inTheApp: edge.inTheApp }))
vi.mock('#src/native/storeOps.ts', () => ({ manageInApp: edge.manageInApp }))
vi.mock('#src/data/accessApi.ts', () => ({ fetchAccessStatus: edge.status }))
vi.mock('./plansAsk', () => ({ askForPlans: edge.askForPlans }))
vi.mock('../hooks/useConnectivity', () => ({ useConnectivity: () => edge.online }))

const ask = vi.fn()
const OVER: Entitlement = {
  state: 'free_month_over',
  entitled: false,
  renews: false,
  until: new Date(2027, 0, 20, 12).toISOString(),
}
const show = (entitlement: Entitlement | undefined) =>
  render(
    <SubscriptionSetting
      session={{
        account: 'u1',
        signIns: [{ provider: 'google', email: 'name@example.com', first: true }],
        sessions: 1,
        entitlement,
        onComputer: false,
        ask,
        signedOut: () => undefined,
      }}
    />,
  )
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const settle = () => act(() => vi.advanceTimersByTimeAsync(0))
const eggs = () => document.querySelectorAll('svg[aria-hidden="true"]').length

beforeEach(() => vi.useFakeTimers({ now: new Date(2027, 1, 1, 12) }))
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  edge.inTheApp.mockReturnValue(true)
  edge.online = true
})

describe('the subscription in Settings', () => {
  it('brings up the plans the way + does, in the app', async () => {
    show(OVER)
    expect(screen.getByText('No subscription')).toBeTruthy()
    expect(eggs()).toBe(1)
    press('Subscribe')
    await settle()
    expect(edge.askForPlans).toHaveBeenCalledWith('see')
  })

  it('opens the plans from See the plans in the free month, while she may write', async () => {
    show({ state: 'free_month', entitled: true, renews: false, until: new Date(2027, 1, 20, 12).toISOString() })
    press('See the plans')
    await settle()
    expect(edge.askForPlans).toHaveBeenCalledWith('see')
  })

  it('in a browser asks the server again, and says what it found', async () => {
    edge.inTheApp.mockReturnValue(false)
    edge.status.mockResolvedValue({ mayWrite: false, entitlement: { state: 'free_month_over', entitled: false } })
    show(OVER)
    press('I’ve subscribed')
    await settle()
    expect(screen.getByText('No subscription found for this account yet.')).toBeTruthy()
    edge.status.mockResolvedValue({ mayWrite: true })
    press('I’ve subscribed')
    await settle()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('manages a paid one with Apple', async () => {
    show({
      state: 'paying',
      entitled: true,
      renews: true,
      until: new Date(2027, 1, 20, 12).toISOString(),
      plan: 'monthly',
    })
    expect(screen.getByText('Keel monthly')).toBeTruthy()
    press('Manage subscription')
    await settle()
    expect(edge.manageInApp).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('tries again when Keel could not check, and draws no egg it cannot fill truly', () => {
    show(undefined)
    expect(eggs()).toBe(0)
    press('Try again')
    expect(ask).toHaveBeenCalledOnce()
  })

  it('says only that it is offline while it is', () => {
    edge.online = false
    show(OVER)
    expect(screen.getByText('You’re offline')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(eggs()).toBe(0)
  })
})
