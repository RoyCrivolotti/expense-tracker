// @vitest-environment jsdom
/**
 * The Dashboard's card and Settings read one clock: when a day passes with the app open, the one that comes on screen
 * second says the same tense as the one already up, whichever comes first.
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entitlement } from '#src/data/accessApi.ts'
import type { Session } from '../access/sessionContext'
import { SubscriptionNotice } from './SubscriptionNotice'
import { SubscriptionSetting } from './SubscriptionSetting'

vi.mock('#src/native/keelChannel.ts', () => ({ inTheApp: () => false }))
vi.mock('#src/native/purchase.ts', () => ({
  subscribe: vi.fn(),
  claimUnfinished: vi.fn(() => Promise.resolve([])),
  refreshWithApple: vi.fn(() => Promise.resolve()),
}))
vi.mock('#src/native/storeOps.ts', () => ({ manageInApp: vi.fn() }))
vi.mock('#src/data/accessApi.ts', () => ({ fetchAccessStatus: vi.fn() }))
vi.mock('../hooks/useConnectivity', () => ({ useConnectivity: () => true }))

const ENDS = new Date(2027, 1, 2, 12).toISOString()
const MONTH: Entitlement = { state: 'free_month', entitled: true, renews: false, until: ENDS }
const session: Session = {
  account: 'u1',
  signIns: [{ provider: 'google', email: 'name@example.com', first: true }],
  sessions: 1,
  entitlement: MONTH,
  onComputer: false,
  ask: vi.fn(),
  signedOut: () => undefined,
}
const Dashboard = () => <SubscriptionNotice session={session} dashboard empty={false} openExport={() => undefined} />
const Settings = () => <SubscriptionSetting session={session} />

beforeEach(() => vi.useFakeTimers({ now: new Date(2027, 1, 1, 12) }))
afterEach(() => vi.useRealTimers())

describe('one clock for the Dashboard and Settings', () => {
  it('says the day passed on both, when Settings comes on screen after it, the Dashboard already up', () => {
    const dashboard = render(<Dashboard />)
    expect(screen.getByText('Your free month ends on 2 February 2027')).toBeTruthy()
    // A day passes with the app open, sooner than the hourly tick.
    vi.setSystemTime(new Date(2027, 1, 3, 12))
    const settings = render(<Settings />)
    expect(screen.getByText('Your free month ended on 2 February 2027.')).toBeTruthy()
    expect(screen.getByText('Your free month ended on 2 February 2027')).toBeTruthy()
    expect(screen.queryByText('Your free month ends on 2 February 2027')).toBeNull()
    settings.unmount()
    dashboard.unmount()
  })

  it('and the other way round: the Dashboard coming back finds Settings’ day', () => {
    const settings = render(<Settings />)
    expect(screen.getByText(/^Until 2 February 2027\./)).toBeTruthy()
    vi.setSystemTime(new Date(2027, 1, 3, 12))
    const dashboard = render(<Dashboard />)
    expect(screen.getByText('Your free month ended on 2 February 2027')).toBeTruthy()
    expect(screen.getByText('Your free month ended on 2 February 2027.')).toBeTruthy()
    dashboard.unmount()
    settings.unmount()
  })

  it('moves on for both on the hour', async () => {
    render(
      <>
        <Dashboard />
        <Settings />
      </>,
    )
    vi.setSystemTime(new Date(2027, 1, 2, 11, 30))
    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000))
    expect(screen.getByText('Your free month ended on 2 February 2027')).toBeTruthy()
    expect(screen.getByText('Your free month ended on 2 February 2027.')).toBeTruthy()
  })
})
