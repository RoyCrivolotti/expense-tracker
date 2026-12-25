// @vitest-environment jsdom
/**
 * The subscription's card and line as drawn, and what each button does. The server and the iPhone app are stood in for at
 * the edge of the page, with invented people and dates.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccessStatusResponse, Entitlement } from '#src/data/accessApi.ts'
import { ApiError } from '#src/data/apiClient.ts'
import type { Session } from '../access/sessionContext'
import { APPLE_SUBSCRIPTIONS as SETTINGS_PAGE } from '../settings/useManage'
import { ConnectivityProvider } from '../hooks/ConnectivityProvider'
import { SubscriptionNotice } from './SubscriptionNotice'
import { APPLE_SUBSCRIPTIONS } from './useSubscriptionActs'

const edge = vi.hoisted(() => ({
  inTheApp: vi.fn(() => false),
  subscribe: vi.fn(() => Promise.resolve({ app: { outcome: 'cancelled' }, claims: [] })),
  claimUnfinished: vi.fn(() => Promise.resolve([])),
  refreshWithApple: vi.fn(() => Promise.resolve()),
  manageInApp: vi.fn(() => Promise.resolve({ outcome: 'managed' })),
  status: vi.fn<() => Promise<Pick<AccessStatusResponse, 'mayWrite'>>>(),
}))
vi.mock('#src/native/keelChannel.ts', () => ({ inTheApp: edge.inTheApp }))
vi.mock('#src/native/purchase.ts', () => ({
  subscribe: edge.subscribe,
  claimUnfinished: edge.claimUnfinished,
  refreshWithApple: edge.refreshWithApple,
}))
vi.mock('#src/native/storeOps.ts', () => ({ manageInApp: edge.manageInApp }))
vi.mock('#src/data/accessApi.ts', () => ({ fetchAccessStatus: edge.status }))

const NOW = new Date(2027, 1, 1, 12)
const ask = vi.fn()
const openExport = vi.fn()

const MONTH_OVER: Entitlement = {
  state: 'free_month_over',
  entitled: false,
  until: new Date(2027, 0, 20, 12).toISOString(),
  renews: false,
  removeAfter: new Date(2027, 3, 20, 12).toISOString(),
  removalOn: true,
}

function sessionWith(
  entitlement: Entitlement | undefined,
  provider = 'google',
): Session {
  return {
    account: 'u1',
    signIns: [{ provider, email: 'name@example.com', first: true }],
    sessions: 1,
    entitlement,
    onComputer: false,
    ask,
    signedOut: () => undefined,
  }
}

function show(
  entitlement: Entitlement | undefined,
  { dashboard = true, quiet = false, provider = 'google', empty = false } = {},
) {
  const notice = (
    <SubscriptionNotice
      session={sessionWith(entitlement, provider)}
      dashboard={dashboard}
      empty={empty}
      openExport={openExport}
    />
  )
  // A saved copy stands in for the server's answer: the app says so itself.
  return render(quiet ? <ConnectivityProvider fromCache>{notice}</ConnectivityProvider> : notice)
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const settle = () => act(() => vi.advanceTimersByTimeAsync(0))

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  edge.inTheApp.mockReturnValue(false)
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('on the Dashboard', () => {
  it('tells the whole story, with the day the ledger is kept until', () => {
    show(MONTH_OVER)
    const card = screen.getByRole('region', { name: 'Your free month ended on 20 January 2027' })
    expect(within(card).getByText(/Keel keeps your ledger until the 20th of April 2027\./)).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'I’ve subscribed' })).toBeTruthy()
  })

  it.each([false, undefined])(
    'names no removal day, and offers no Export for one, while the removal is off (%s)',
    (removalOn) => {
      const nearAndPast = [new Date(2027, 1, 10, 12), new Date(2027, 0, 10, 12)]
      for (const day of nearAndPast) {
        const rest: Entitlement = { ...MONTH_OVER, removeAfter: day.toISOString() }
        delete rest.removalOn
        const view = show(removalOn === undefined ? rest : { ...rest, removalOn })
        expect(screen.getByRole('region', { name: 'Your free month ended on 20 January 2027' })).toBeTruthy()
        expect(screen.queryByText(/Keel keeps your ledger|deleted/)).toBeNull()
        expect(screen.queryByRole('button', { name: 'Export' })).toBeNull()
        view.unmount()
      }
    },
  )

  it('never tells Apple’s reviewer of a removal, which never comes to that account', () => {
    show({ ...MONTH_OVER, state: 'lapsed', until: null }, { provider: 'review' })
    expect(screen.getByRole('region', { name: 'You don’t have a subscription' })).toBeTruthy()
    expect(screen.queryByText(/Keel keeps your ledger/)).toBeNull()
  })

  it('says nothing while it is quiet, or there is nothing to say', () => {
    show(MONTH_OVER, { quiet: true })
    expect(screen.queryByRole('region')).toBeNull()
    show({ state: 'paying', entitled: true, until: new Date(2027, 1, 2).toISOString(), renews: false })
    expect(screen.queryByRole('region')).toBeNull()
  })
})

describe('on every other tab', () => {
  it('says it in one line, and nothing of the last week', () => {
    show(MONTH_OVER, { dashboard: false })
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Your free month is over.Subscribe')
  })

  it.each([
    { state: 'free_month', entitled: true, until: new Date(2027, 1, 3, 12).toISOString() },
    { state: 'grace', entitled: true, until: new Date(2027, 1, 3, 12).toISOString() },
  ] as const)('is quiet while everything still works: %j', (entitlement) => {
    show(entitlement, { dashboard: false })
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('the buttons', () => {
  it('open the plans in the iPhone app, and ask the server again once they have gone', async () => {
    edge.inTheApp.mockReturnValue(true)
    show(MONTH_OVER)
    press('Subscribe')
    await settle()
    expect(edge.subscribe).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('in a browser open the sheet that says where to buy, from the line', async () => {
    show(MONTH_OVER, { dashboard: false })
    press('Subscribe')
    await settle()
    const sheet = screen.getByRole('alertdialog', { name: 'Subscribe in the iPhone app' })
    expect(sheet.textContent).toContain('Sign in there with Google (name@example.com), as you did here.')
    expect(edge.subscribe).not.toHaveBeenCalled()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Not now' }))
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it.each([
    [
      { mayWrite: false, entitlement: { state: 'free_month_over', entitled: false } },
      'No subscription found for this account yet.',
    ],
    [{ mayWrite: false }, 'Keel can’t check your subscription right now.'],
    [new TypeError('Load failed'), 'Can’t reach Keel. Check your connection and try again.'],
    [new ApiError('Server error', 500), 'Keel can’t check your subscription right now.'],
  ])('say what [I’ve subscribed] found when the server answers %j', async (answer, line) => {
    edge.status.mockImplementation(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)))
    show(MONTH_OVER)
    press('I’ve subscribed')
    await settle()
    expect(screen.getByText(line)).toBeTruthy()
    expect(ask).not.toHaveBeenCalled()
  })

  it('ask one question at a time, however often [I’ve subscribed] is pressed', async () => {
    let answer: (status: { mayWrite: boolean }) => void = () => undefined
    edge.status.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    show(MONTH_OVER)
    press('I’ve subscribed')
    press('I’ve subscribed')
    press('I’ve subscribed')
    expect(edge.status).toHaveBeenCalledOnce()
    answer({ mayWrite: false })
    await settle()
    press('I’ve subscribed')
    expect(edge.status).toHaveBeenCalledTimes(2)
  })

  it('let the app open when [I’ve subscribed] finds it, through the gate', async () => {
    edge.status.mockResolvedValue({ mayWrite: true })
    show(MONTH_OVER)
    press('I’ve subscribed')
    await settle()
    expect(ask).toHaveBeenCalledOnce()
    expect(screen.queryByText('No subscription found for this account yet.')).toBeNull()
  })

  it('open Apple’s page in a browser, and have Apple asked again once the person is back', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    show({ state: 'grace', entitled: true, until: new Date(2027, 1, 8, 12).toISOString() })
    press('Manage subscription')
    expect(APPLE_SUBSCRIPTIONS).toBe(SETTINGS_PAGE)
    expect(opened).toHaveBeenCalledWith(APPLE_SUBSCRIPTIONS, '_blank', 'noopener')
    expect(ask).not.toHaveBeenCalled()
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(edge.refreshWithApple).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledOnce()
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('open Apple’s own sheet in the app', async () => {
    edge.inTheApp.mockReturnValue(true)
    show({ ...MONTH_OVER, state: 'billing_retry' })
    press('Manage subscription')
    await settle()
    expect(edge.manageInApp).toHaveBeenCalledOnce()
    expect(edge.refreshWithApple).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('have Apple asked once while a renewal is not yet heard of, and not while paid', async () => {
    show({ state: 'paying', entitled: true, until: new Date(2027, 1, 20, 12).toISOString(), renews: true })
    await settle()
    expect(edge.refreshWithApple).not.toHaveBeenCalled()
    const renewing = {
      state: 'renewing',
      entitled: true,
      until: new Date(2027, 0, 31, 12).toISOString(),
      renews: true,
    } as const
    const view = show(renewing)
    await settle()
    view.rerender(
      <SubscriptionNotice session={sessionWith(renewing)} dashboard empty={false} openExport={openExport} />,
    )
    await settle()
    expect(edge.refreshWithApple).toHaveBeenCalledOnce()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('ask again, and lead to the export', () => {
    show(undefined)
    press('Try again')
    expect(ask).toHaveBeenCalledOnce()
    show({ ...MONTH_OVER, removeAfter: new Date(2027, 1, 10, 12).toISOString() })
    press('Export')
    expect(openExport).toHaveBeenCalledOnce()
  })
})

describe('the clock', () => {
  it('turns the last week on while the app stays open', async () => {
    show({ state: 'free_month', entitled: true, until: new Date(2027, 1, 8, 13).toISOString() })
    expect(screen.queryByRole('region')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000))
    expect(screen.getByRole('region', { name: 'Your free month ends on 8 February 2027' })).toBeTruthy()
  })
})
