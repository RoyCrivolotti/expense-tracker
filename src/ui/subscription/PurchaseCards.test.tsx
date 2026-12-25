// @vitest-environment jsdom
/**
 * Buying from the card in the iPhone app, and what the page says of it. The app and the server are stood in for at the
 * edge of the page (`purchase.ts`), with invented transactions: nothing is said before the server has answered.
 */
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entitlement } from '#src/data/accessApi.ts'
import type { Claim, StoreVisit } from '#src/native/purchase.ts'
import type { Session } from '../access/sessionContext'
import { ToastContext } from '../hooks/useToast'
import { answerPlansWith, askForPlans } from './plansAsk'
import { SubscriptionNotice } from './SubscriptionNotice'
import type { Outcome } from './purchaseOutcome'
import { RETRY_AFTER_MS, usePurchase } from './usePurchase'

const edge = vi.hoisted(() => ({
  subscribe: vi.fn<(onHanded?: () => void) => Promise<StoreVisit>>(),
  claimUnfinished: vi.fn<() => Promise<Claim[]>>(() => Promise.resolve([])),
  inTheApp: vi.fn(() => true),
}))
vi.mock('#src/native/keelChannel.ts', () => ({ inTheApp: edge.inTheApp }))
vi.mock('#src/native/purchase.ts', () => ({ subscribe: edge.subscribe, claimUnfinished: edge.claimUnfinished }))
vi.mock('#src/native/storeOps.ts', () => ({ manageInApp: vi.fn() }))
vi.mock('#src/data/accessApi.ts', () => ({ fetchAccessStatus: vi.fn() }))

const ask = vi.fn()
const OVER: Entitlement = {
  state: 'free_month_over',
  entitled: false,
  until: new Date(2027, 0, 20, 12).toISOString(),
  removeAfter: new Date(2027, 3, 20, 12).toISOString(),
}
const session: Session = {
  account: 'u1',
  signIns: [{ provider: 'apple', email: null, first: true }],
  sessions: 1,
  entitlement: OVER,
  onComputer: false,
  ask,
  signedOut: () => undefined,
}
const THEIRS: Claim = { id: '2000000000000001', said: 'theirs', entitled: true }
const bought: StoreVisit = { app: { outcome: 'purchased', ids: [THEIRS.id] }, claims: [THEIRS] }

const PAYING: Entitlement = { state: 'paying', entitled: true, until: new Date(2027, 1, 20, 12).toISOString() }
const settle = () => act(() => vi.advanceTimersByTimeAsync(0))
const show = (
  dashboard = true,
  entitlement: Entitlement = OVER,
) =>
  render(
    <SubscriptionNotice
      session={{ ...session, entitlement }}
      dashboard={dashboard}
      empty={false}
      openExport={() => undefined}
    />,
  )
/** The page as it opens on its saved copy, before the server has said whether she may write, and once it has. */
const showUnknown = () => {
  const card = (entitlement: Entitlement | undefined) => (
    <SubscriptionNotice
      session={{ ...session, entitlement }}
      dashboard={true}
      empty={false}
      openExport={() => undefined}
    />
  )
  const view = render(card(undefined))
  return { answered: (entitlement: Entitlement) => view.rerender(card(entitlement)) }
}
const returning = async () => {
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await settle()
}
const spoken = () => document.querySelector('[aria-live="polite"]')?.textContent
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const region = (name: string) => screen.queryByRole('region', { name })

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 1, 1, 12) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  edge.claimUnfinished.mockImplementation(() => Promise.resolve([]))
  edge.inTheApp.mockReturnValue(true)
})

describe('a purchase from the card', () => {
  it('says it is confirming only once the app has handed it over, and thanks only on the server’s word', async () => {
    let answer: (visit: StoreVisit) => void = () => undefined
    edge.subscribe.mockImplementation((onHanded) => {
      setTimeout(() => onHanded?.(), 100)
      return new Promise((resolve) => (answer = resolve))
    })
    show()
    await settle()
    press('Subscribe')
    await settle()
    // Apple's screen is up: the page says nothing yet.
    expect(region('Your free month ended on 20 January 2027')).not.toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(region('Confirming your purchase…')).not.toBeNull()
    expect(region('Your free month ended on 20 January 2027')).toBeNull()
    expect(ask).not.toHaveBeenCalled()
    answer(bought)
    await settle()
    expect(region('Thank you')).not.toBeNull()
    expect(ask).toHaveBeenCalledOnce()
    // Its egg is full, and rises to full from empty as she looks.
    const clip = region('Thank you')!.querySelector('rect')
    expect(clip?.getAttribute('y')).toBe('16')
    expect(clip?.getAttribute('style')).toBe('--egg-from: 51px;')
  })

  it('takes the thanks away with ×, and the card comes back if there is still no subscription', async () => {
    edge.subscribe.mockResolvedValue(bought)
    show()
    press('Subscribe')
    await settle()
    fireEvent.click(within(region('Thank you')!).getByRole('button', { name: 'Close' }))
    await settle()
    expect(region('Thank you')).toBeNull()
    expect(region('Your free month ended on 20 January 2027')).not.toBeNull()
  })

  it('says the subscription is back when Apple found one bought before', async () => {
    edge.subscribe.mockResolvedValue({ app: { outcome: 'restored', ids: [THEIRS.id] }, claims: [THEIRS] })
    show(false)
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
    await settle()
    expect(region('Your subscription is back')).not.toBeNull()
    expect(screen.queryByText('Your free month is over.')).toBeNull()
  })

  it('says whose it is when it is another Keel account’s, over the page', async () => {
    edge.subscribe.mockResolvedValue({
      app: { outcome: 'alreadySubscribed', ids: ['9'] },
      claims: [{ id: '9', said: 'elsewhere' }],
    })
    show()
    press('Subscribe')
    await settle()
    const sheet = screen.getByRole('alertdialog', { name: 'This subscription is used by another Keel account' })
    expect(sheet.textContent).toContain('To use it, sign in to that one.')
    fireEvent.click(within(sheet).getByRole('button', { name: 'OK' }))
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(region('Your free month ended on 20 January 2027')).not.toBeNull()
  })

  it('says what only the page knows when the plans did not open, and nothing when the app said it', async () => {
    edge.subscribe.mockResolvedValue({ app: { outcome: 'failed', why: 'keel-unreachable', told: false }, claims: [] })
    show()
    press('Subscribe')
    await settle()
    expect(screen.getByRole('alertdialog', { name: 'Can’t reach Keel' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    await act(() => vi.advanceTimersByTimeAsync(500))
    edge.subscribe.mockResolvedValue({ app: { outcome: 'failed', why: 'offline', told: true }, claims: [] })
    press('Subscribe')
    await settle()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('waits for an approval, which arrives when the app comes back to the front', async () => {
    edge.subscribe.mockResolvedValue({ app: { outcome: 'awaitingApproval' }, claims: [] })
    show()
    press('Subscribe')
    await settle()
    expect(region('Waiting for approval')).not.toBeNull()
    edge.claimUnfinished.mockResolvedValue([THEIRS])
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
    expect(region('Thank you')).not.toBeNull()
  })
})

describe('a purchase Apple has and the server has not answered for', () => {
  it('is claimed at the start, and thanked for when the person could not write before', async () => {
    edge.claimUnfinished.mockResolvedValue([THEIRS])
    show()
    await settle()
    expect(edge.claimUnfinished).toHaveBeenCalledOnce()
    expect(region('Thank you')).not.toBeNull()
    expect(ask).toHaveBeenCalledOnce()
  })

  it.each<[string, Entitlement]>([
    ['a renewal, to someone paying', PAYING],
    ['a refund the app still holds, to someone in the free month', { ...PAYING, state: 'free_month' }],
  ])('says nothing of %s, which nobody just bought, and asks the server quietly', async (_, entitlement) => {
    edge.claimUnfinished.mockResolvedValue([THEIRS])
    show(true, entitlement)
    await settle()
    await returning()
    expect(edge.claimUnfinished).toHaveBeenCalledTimes(2)
    expect(region('Thank you')).toBeNull()
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('says nothing of a renewal claimed before a slow status has answered, nor once it has', async () => {
    edge.claimUnfinished.mockResolvedValue([THEIRS])
    const { answered } = showUnknown()
    await settle()
    expect(edge.claimUnfinished).toHaveBeenCalledOnce()
    answered(PAYING)
    await settle()
    expect(region('Thank you')).toBeNull()
  })

  it('says nothing of a purchase left unanswered while it opened offline, nor of the renewal once online', async () => {
    edge.claimUnfinished.mockResolvedValue([{ id: '7', said: 'not-yet' }])
    const { answered } = showUnknown()
    await settle()
    expect(region('Apple has your purchase')).toBeNull()
    answered(PAYING)
    edge.claimUnfinished.mockResolvedValue([{ ...THEIRS, id: '7' }])
    await act(() => vi.advanceTimersByTimeAsync(RETRY_AFTER_MS[0]!))
    await returning()
    expect(region('Thank you')).toBeNull()
    expect(region('Apple has your purchase')).toBeNull()
  })

  it('still thanks, once the server has said she could not write, for what the app claims at the next return', async () => {
    edge.claimUnfinished.mockResolvedValue([{ id: '7', said: 'not-yet' }])
    const { answered } = showUnknown()
    await settle()
    answered(OVER)
    edge.claimUnfinished.mockResolvedValue([{ ...THEIRS, id: '7' }])
    await returning()
    expect(region('Thank you')).not.toBeNull()
  })

  it('thanks someone paying for a purchase they just made', async () => {
    edge.subscribe.mockResolvedValue(bought)
    show(true, { ...PAYING, state: 'free_month', until: new Date(2027, 1, 3, 12).toISOString() })
    press('See the plans')
    await settle()
    expect(region('Thank you')).not.toBeNull()
  })

  it('is claimed again after 1, 2, 4, 8, 16 and 32 minutes, then says Keel stopped trying, and closes', async () => {
    expect(RETRY_AFTER_MS).toEqual([1, 2, 4, 8, 16, 32].map((minutes) => minutes * 60_000))
    edge.claimUnfinished.mockResolvedValue([{ id: '7', said: 'not-yet' }])
    show()
    await settle()
    expect(region('Apple has your purchase')?.textContent).toContain('goes on trying by itself')
    let calls = 1
    for (const wait of RETRY_AFTER_MS) {
      await act(() => vi.advanceTimersByTimeAsync(wait - 1))
      expect(edge.claimUnfinished).toHaveBeenCalledTimes(calls)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(edge.claimUnfinished).toHaveBeenCalledTimes(++calls)
    }
    expect(region('Apple has your purchase')?.textContent).toContain('Keel couldn’t confirm it. Don’t buy it again')
    await act(() => vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000))
    expect(edge.claimUnfinished).toHaveBeenCalledTimes(calls)
    // Try now is one fresh try, not another hour of them, and the card still says Keel stopped.
    press('Try now')
    await settle()
    expect(edge.claimUnfinished).toHaveBeenCalledTimes(++calls)
    await act(() => vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000))
    expect(edge.claimUnfinished).toHaveBeenCalledTimes(calls)
    expect(region('Apple has your purchase')?.textContent).toContain('Keel couldn’t confirm it. Don’t buy it again')
    fireEvent.click(within(region('Apple has your purchase')!).getByRole('button', { name: 'Close' }))
    await settle()
    expect(region('Apple has your purchase')).toBeNull()
    expect(region('Your free month ended on 20 January 2027')).not.toBeNull()
  })

  it('is said until the server answers, whatever the app’s list says meanwhile', async () => {
    edge.claimUnfinished.mockResolvedValue([{ id: '7', said: 'not-yet' }])
    show()
    await settle()
    edge.claimUnfinished.mockResolvedValue([])
    press('Try now')
    await returning()
    expect(region('Apple has your purchase')).not.toBeNull()
    edge.claimUnfinished.mockResolvedValue([{ ...THEIRS, id: '7' }])
    press('Try now')
    await settle()
    expect(region('Thank you')).not.toBeNull()
  })

  it('is claimed only in the iPhone app, and only when the page is looked at', async () => {
    edge.inTheApp.mockReturnValue(false)
    show()
    await returning()
    expect(edge.claimUnfinished).not.toHaveBeenCalled()
    edge.inTheApp.mockReturnValue(true)
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await returning()
    expect(edge.claimUnfinished).not.toHaveBeenCalled()
    hidden.mockRestore()
    await returning()
    expect(edge.claimUnfinished).toHaveBeenCalledOnce()
  })
})

describe('once Keel stopped trying by itself', () => {
  it('keeps saying so through Try now, never for a moment that it goes on trying', async () => {
    edge.claimUnfinished.mockResolvedValue([{ id: '7', said: 'not-yet' }])
    const seen: (Outcome | null)[] = []
    const { result } = renderHook(() => {
      const purchase = usePurchase(ask, false, vi.fn())
      seen.push(purchase.outcome)
      return purchase
    })
    await settle()
    for (const wait of RETRY_AFTER_MS) await act(() => vi.advanceTimersByTimeAsync(wait))
    expect(result.current.outcome).toEqual({ kind: 'unconfirmed', stopped: true })
    seen.length = 0
    act(() => result.current.tryNow())
    await settle()
    expect(edge.claimUnfinished).toHaveBeenCalledTimes(RETRY_AFTER_MS.length + 2)
    expect(seen.filter((outcome) => outcome?.kind === 'unconfirmed' && !outcome.stopped)).toEqual([])
    expect(result.current.outcome).toMatchObject({ kind: 'unconfirmed', stopped: true })
  })
})

describe('one thing at a time', () => {
  it('claims once however often the page comes back while a claim is out', async () => {
    let answer: (claims: Claim[]) => void = () => undefined
    edge.claimUnfinished.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    show()
    await settle()
    await returning()
    press('Subscribe')
    await returning()
    expect(edge.claimUnfinished).toHaveBeenCalledOnce()
    expect(edge.subscribe).not.toHaveBeenCalled()
    answer([])
    await settle()
    expect(edge.subscribe).toHaveBeenCalledOnce()
  })

  it('buys once however often Subscribe is pressed', async () => {
    let paid: (visit: StoreVisit) => void = () => undefined
    edge.subscribe.mockImplementation(() => new Promise((resolve) => (paid = resolve)))
    show()
    await settle()
    press('Subscribe')
    press('Subscribe')
    await settle()
    expect(edge.subscribe).toHaveBeenCalledOnce()
    paid(bought)
    await settle()
    expect(region('Thank you')).not.toBeNull()
    // The second press was not kept for later either.
    expect(edge.subscribe).toHaveBeenCalledOnce()
  })

  it('never lets a claim that answers late put back what the person closed', async () => {
    edge.claimUnfinished.mockResolvedValue([{ id: '7', said: 'not-yet' }])
    show()
    await settle()
    let answer: (claims: Claim[]) => void = () => undefined
    edge.claimUnfinished.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    press('Try now')
    fireEvent.click(within(region('Apple has your purchase')!).getByRole('button', { name: 'Close' }))
    await settle()
    answer([{ id: '7', said: 'not-yet' }])
    await settle()
    expect(region('Apple has your purchase')).toBeNull()
  })
})

describe('a purchase the server says no longer runs', () => {
  it('says so, rather than nothing, and closes', async () => {
    edge.subscribe.mockResolvedValue({ ...bought, claims: [{ ...THEIRS, entitled: false }] })
    show()
    press('Subscribe')
    await settle()
    const card = region('This subscription isn’t running')
    expect(card?.textContent).toContain(
      'Apple says it has ended or was refunded. To add or change anything, subscribe again.',
    )
    fireEvent.click(within(card!).getByRole('button', { name: 'Close' }))
    await settle()
    expect(region('Your free month ended on 20 January 2027')).not.toBeNull()
  })
})

describe('waiting for approval', () => {
  it('closes, brings the card back with a quiet line, and ends when the purchase comes', async () => {
    edge.subscribe.mockResolvedValue({ app: { outcome: 'awaitingApproval' }, claims: [] })
    show()
    press('Subscribe')
    await settle()
    fireEvent.click(within(region('Waiting for approval')!).getByRole('button', { name: 'Close' }))
    await settle()
    expect(region('Your free month ended on 20 January 2027')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy()
    expect(screen.getByText('A purchase is waiting for approval.')).toBeTruthy()
    edge.claimUnfinished.mockResolvedValue([THEIRS])
    await returning()
    expect(region('Thank you')).not.toBeNull()
    expect(screen.queryByText('A purchase is waiting for approval.')).toBeNull()
    fireEvent.click(within(region('Thank you')!).getByRole('button', { name: 'Close' }))
    await settle()
    expect(screen.queryByText('A purchase is waiting for approval.')).toBeNull()
  })
})

describe('what a screen reader hears', () => {
  it('is each change once, and nothing new at each try', async () => {
    let answer: (visit: StoreVisit) => void = () => undefined
    edge.subscribe.mockImplementation((onHanded) => {
      onHanded?.()
      return new Promise((resolve) => (answer = resolve))
    })
    show()
    await settle()
    expect(spoken()).toBe('')
    press('Subscribe')
    await settle()
    expect(spoken()).toBe('Confirming your purchase…')
    answer({ ...bought, claims: [{ id: '7', said: 'not-yet' }] })
    await settle()
    expect(spoken()).toBe('Apple has your purchase')
    await act(() => vi.advanceTimersByTimeAsync(RETRY_AFTER_MS[0]!))
    expect(spoken()).toBe('Apple has your purchase')
  })
})

describe('a purchase made for something the person tried', () => {
  afterEach(() => {
    answerPlansWith(null)
    Object.defineProperty(navigator, 'userActivation', { value: undefined, configurable: true })
  })

  it('says only "Thank you", over what she was doing, and lets it through', async () => {
    const showToast = vi.fn()
    edge.subscribe.mockResolvedValue(bought)
    render(
      <ToastContext.Provider value={{ showToast }}>
        <SubscriptionNotice session={session} dashboard empty={false} openExport={() => undefined} />
      </ToastContext.Provider>,
    )
    await settle()
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: true }, configurable: true })
    let may: boolean | undefined
    await act(async () => {
      may = await askForPlans('change')
    })
    expect(may).toBe(true)
    expect(region('Thank you')).toBeNull()
    expect(showToast).toHaveBeenCalledOnce()
    expect(showToast.mock.calls[0]![0]).toBe('Thank you')
  })
})
