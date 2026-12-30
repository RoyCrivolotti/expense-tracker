import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import * as cardsApi from '#src/data/captureCardsApi.ts'
import * as decisions from '#src/data/recommendationDecisionsApi.ts'
import * as api from '#src/data/recommendationsApi.ts'
import { ALREADY_DECIDED } from '#src/domain/capture/alreadyDecided.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { pushAt, arrivedAt, makeRecommendation, makeReviewModel } from '#src/testing/reviewKit.ts'
import type { ExpenseActions } from '../actions'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastContext } from '../hooks/useToast'
import { ReviewProvider } from './ReviewProvider'
import { useReviewCore } from './reviewContext'
import { useReviewApi } from './useReviewApi'
import { UNDO_SHORTCUT } from '../components/toastShortcuts'
import { UNDO_MS } from './usePendingAction'

vi.mock('#src/data/captureCardsApi.ts', async (original) => ({
  ...(await original<typeof cardsApi>()),
  linkCard: vi.fn(),
}))
vi.mock('#src/data/recommendationsApi.ts', async (original) => ({
  ...(await original<typeof api>()),
  fetchRecommendations: vi.fn(),
}))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  muteWording: vi.fn(),
}))

const A = '0b0c0d0e-1111-4222-8333-444455556661'
const B = '0b0c0d0e-1111-4222-8333-444455556662'
const C = '0b0c0d0e-1111-4222-8333-444455556663'
const model = makeReviewModel()
const showToast = vi.fn()
const dismissToast = vi.fn()

function Probe() {
  const core = useReviewCore()
  return core ? <Rows core={core} /> : null
}

function Rows({ core }: { core: NonNullable<ReturnType<typeof useReviewCore>> }) {
  const r = useReviewApi(core)
  return (
    <div>
      <p data-testid="count">{r.count}</p>
      <p data-testid="listed">{r.listed}</p>
      <p data-testid="write">{String(r.canWrite)}</p>
      <p data-testid="out">{r.totals?.outCents}</p>
      {r.views.map((v) => (
        <div key={v.rec.id} data-testid={v.rec.id}>
          <span>{v.description}</span>
          <span data-testid={`name-${v.rec.id.slice(-1)}`}>
            {v.unnamed ? 'Unnamed' : `${v.description}|${v.categoryName ?? ''}`}
          </span>
          <span data-testid={`ready-${v.rec.id.slice(-1)}`}>
            {v.oneTap ? 'ready' : `review:${v.accountId ?? 'none'}`}
          </span>
          <span>{r.failures.get(v.rec.id)}</span>
          <button onClick={() => r.add(v)}>add {v.rec.id.slice(-1)}</button>
          <button onClick={() => r.dontAdd(v)}>skip {v.rec.id.slice(-1)}</button>
          <button onClick={() => r.review(v)}>review {v.rec.id.slice(-1)}</button>
        </div>
      ))}
    </div>
  )
}

const page = (...recs: api.RecommendationInfo[]): api.RecommendationPage => ({
  recommendations: recs,
  next: null,
  openCount: recs.length,
})
const known = (
  id: string,
  over: Partial<api.RecommendationInfo> = {},
) => makeRecommendation({ id, ...over })

async function show(
  recs: api.RecommendationInfo[],
  readOnly = false,
  counts: Partial<api.RecommendationPage> = {},
) {
  const actions: ExpenseActions | undefined = readOnly
    ? undefined
    : makeActions({ submitRecommendation: vi.fn().mockResolvedValue(makeTransaction({ id: 50 })) })
  vi.mocked(api.fetchRecommendations).mockResolvedValue({ ...page(...recs), ...counts })
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <ToastContext.Provider value={{ showToast, dismissToast }}>
        <ReviewProvider model={model} actions={actions}>
          <Probe />
        </ReviewProvider>
      </ToastContext.Provider>
    </MoneyFormatProvider>,
  )
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
  return actions
}
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = (name: string) => act(() => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  vi.useFakeTimers()
  window.localStorage.clear()
  vi.mocked(decisions.dismissRecommendation).mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  showToast.mockReset()
  dismissToast.mockReset()
})

describe('one tap', () => {
  it('hides the row at once, sends nothing for the undo window, then sends exactly what the toast said', async () => {
    const actions = await show([known(A), known(B, { merchantRaw: 'BRAND NEW PLACE' })])
    expect(screen.getByTestId('count')).toHaveTextContent('2')

    press('add 1')

    expect(screen.queryByTestId(A)).not.toBeInTheDocument()
    expect(screen.getByTestId('count')).toHaveTextContent('1')
    const [text, tone, action, options] = showToast.mock.calls[0] as [
      string,
      string,
      { label: string; shortcut: unknown },
      object,
    ]
    expect(text.split('\n')[1]).toBe('Expense · Eating out · Main Debit · Tue 10 Nov · Nov budget')
    expect([tone, action.label, action.shortcut]).toEqual(['success', 'Undo', UNDO_SHORTCUT])
    expect(options).toEqual({ heldAs: `review:${A}` })
    await tick(UNDO_MS - 1)
    expect(actions!.submitRecommendation).not.toHaveBeenCalled()

    await tick(1)
    expect(actions!.submitRecommendation).toHaveBeenCalledWith(A, {
      date: '2026-11-10',
      budgetMonth: '2026-11',
      description: 'Cafe Example',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 1250,
      cancelled: false,
      flagId: null,
    })
    expect(screen.queryByTestId(A)).not.toBeInTheDocument()
    expect(screen.getByTestId('count')).toHaveTextContent('1')
  })

  it('does nothing for a payment in doubt, however it is pressed', async () => {
    const actions = await show([known(A, { merchantRaw: 'BRAND NEW PLACE' })])

    press('add 1')
    await tick(UNDO_MS * 2)

    expect(actions!.submitRecommendation).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
    expect(screen.getByTestId(A)).toBeInTheDocument()
  })

  it('brings the row back on Undo and sends nothing', async () => {
    const actions = await show([known(A)])
    press('add 1')

    const action = showToast.mock.calls[0]![2] as { onAction: () => void }
    act(() => action.onAction())
    await tick(UNDO_MS * 2)

    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(screen.getByTestId('count')).toHaveTextContent('1')
    expect(actions!.submitRecommendation).not.toHaveBeenCalled()
  })

  it('puts the row back with the reason when the server refuses, and says so', async () => {
    const actions = await show([known(A)])
    vi.mocked(actions!.submitRecommendation!).mockRejectedValue(new Error('That month is full'))

    press('add 1')
    await tick(UNDO_MS)

    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(screen.getByText('That month is full')).toBeInTheDocument()
    expect(showToast).toHaveBeenLastCalledWith("Couldn't add Cafe Example. It is back in the list.", 'error')
  })

  describe('when no answer came', () => {
    const SAID = 'No answer from Keel. 12,50 € Cafe Example may already be added. Adding it again adds nothing twice.'
    /** What went to the server, whose answers are lost until `online`. */
    async function addWithNoAnswer() {
      const sent: string[] = []
      const net = { online: false, sent, answer: () => new Response('{"id":50}', { status: 201 }) }
      vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
        sent.push(`${path} ${new Headers(init?.headers).get('idempotency-key')} ${init?.body as string}`)
        return net.online ? Promise.resolve(net.answer()) : Promise.reject(new TypeError('Failed to fetch'))
      })
      const actions = await show([known(A)])
      vi.mocked(actions!.submitRecommendation!).mockImplementation(api.submitRecommendation)
      press('add 1')
      await tick(UNDO_MS + 4_000)
      return Object.assign(net, { onAdd: actions!.onAdd })
    }
    afterEach(() => {
      api.forgetAdd(A)
      vi.unstubAllGlobals()
    })
    const lastToast = () => (showToast.mock.lastCall as string[])[0]!.replace(/\u00a0/g, ' ')

    it('says that the payment may be added, by its amount and name, and sends the same again', async () => {
      const net = await addWithNoAnswer()
      expect(screen.getByTestId(A)).toBeInTheDocument()
      expect(lastToast()).toBe(SAID)
      net.online = true
      press('add 1')
      await tick(UNDO_MS)
      expect(net.sent).toHaveLength(4)
      expect(new Set(net.sent).size).toBe(1)
      expect(screen.queryByTestId(A)).toBeNull()
      expect(api.unansweredAdd(A)).toBeUndefined()
    })

    it('hands the form what was sent, so that it can only send that again', async () => {
      const { onAdd } = await addWithNoAnswer()
      press('review 1')
      expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ sent: api.unansweredAdd(A) }))
      expect(api.unansweredAdd(A)).toMatchObject({ amountCents: 1250, description: 'Cafe Example' })
    })

    it('does not hide that it may be added when the person dismisses it', async () => {
      const net = await addWithNoAnswer()
      net.online = true
      press('skip 1')
      expect(lastToast()).toContain('It may already be added: look in Transactions.')
      await tick(UNDO_MS)
      expect(api.unansweredAdd(A)).toBeUndefined()
    })
  })

  it('takes a payment that was decided before off the list, and says where to look', async () => {
    const actions = await show([known(A)])
    vi.mocked(actions!.submitRecommendation!).mockRejectedValue(new ApiError(ALREADY_DECIDED, 409))
    vi.mocked(api.fetchRecommendations).mockClear()
    vi.mocked(api.fetchRecommendations).mockResolvedValue(page())

    press('add 1')
    await tick(UNDO_MS)

    expect(screen.queryByTestId(A)).toBeNull()
    expect(showToast).toHaveBeenLastCalledWith(ALREADY_DECIDED, 'error')
    expect(api.fetchRecommendations).toHaveBeenCalled()
  })

  it('says something plain when the failure is not an Error, and clears the reason on the next try', async () => {
    const actions = await show([known(A)])
    vi.mocked(actions!.submitRecommendation!)
      .mockRejectedValueOnce('boom')
      .mockResolvedValue(makeTransaction({ id: 51 }))
    press('add 1')
    await tick(UNDO_MS)
    expect(screen.getByText('Something went wrong')).toBeInTheDocument()

    press('add 1')

    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument()
  })

  it('takes the Undo down when its action is sent, however it is sent', async () => {
    const actions = await show([known(A), known(B)])
    press('add 1')
    await tick(UNDO_MS)
    expect(dismissToast).toHaveBeenCalledWith(`review:${A}`)

    dismissToast.mockClear()
    press('skip 2')
    expect(dismissToast).not.toHaveBeenCalled()
    await tick(UNDO_MS)
    expect(dismissToast).toHaveBeenCalledWith(`review:${B}`)
    expect(actions!.onAdd).not.toHaveBeenCalled()
  })

  it('sends the held action when the app goes out of sight', async () => {
    const actions = await show([known(A)])
    press('add 1')

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })

    expect(actions!.submitRecommendation).toHaveBeenCalledOnce()
  })

  it('cannot add where the app cannot write, and says so', async () => {
    await show([known(A)], true)

    expect(screen.getByTestId('write')).toHaveTextContent('false')
    press('add 1')
    press('skip 1')
    press('review 1')
    await tick(UNDO_MS * 2)

    expect(showToast).not.toHaveBeenCalled()
    expect(decisions.dismissRecommendation).not.toHaveBeenCalled()
    expect(screen.getByTestId(A)).toBeInTheDocument()
  })
})

describe("Don't add", () => {
  it('removes only that payment after the window, creates nothing, and names it in the toast', async () => {
    const actions = await show([known(A), known(B)])

    press('skip 1')

    expect(showToast.mock.calls[0]![0]).toBe('Dismissed \u00b7 Cafe Example')
    await tick(UNDO_MS)
    expect(decisions.dismissRecommendation).toHaveBeenCalledExactlyOnceWith(A)
    expect(actions!.submitRecommendation).not.toHaveBeenCalled()
    expect(screen.queryByTestId(A)).not.toBeInTheDocument()
    expect(screen.getByTestId(B)).toBeInTheDocument()
  })

  it('puts the row back when the server refuses', async () => {
    await show([known(A)])
    vi.mocked(decisions.dismissRecommendation).mockRejectedValue(new Error('Request failed (500)'))

    press('skip 1')
    await tick(UNDO_MS)

    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(showToast).toHaveBeenLastCalledWith("Couldn't remove Cafe Example. It is back in the list.", 'error')
  })
})

describe('review', () => {
  it('opens the add form for the payment placed among the others, skipping any decided meanwhile', async () => {
    const actions = await show([
      known(A),
      known(B, { merchantRaw: 'BRAND NEW PLACE' }),
      known(C, { merchantRaw: 'OTHER NEW PLACE' }),
    ])

    press('review 1')

    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!
    expect(seed).toMatchObject({ recommendationId: A, amountCents: 1250 })
    expect(seed.queue!.spot()).toEqual({ at: 1, of: 3 })
    press('skip 2')
    expect(seed.queue!.spot()).toEqual({ at: 1, of: 2 })
    const next = seed.queue!.next()
    expect(next).toMatchObject({ recommendationId: C })
    expect(next!.queue!.spot()).toEqual({ at: 1, of: 1 })
    expect(next!.queue!.next()).toBeUndefined()
  })

  it('takes the Undo down when the form opens and sends the held action first', async () => {
    const actions = await show([known(A), known(B, { merchantRaw: 'BRAND NEW PLACE' })])
    press('add 1')

    press('review 2')

    expect(dismissToast).toHaveBeenCalledWith(`review:${A}`)
    expect(actions!.onAdd).toHaveBeenCalledOnce()
  })

  it('sends a held action before the form opens, because the form saves at once', async () => {
    const actions = await show([known(A), known(B)])
    press('add 1')

    press('review 2')

    expect(actions!.submitRecommendation).toHaveBeenCalledOnce()
    expect(actions!.onAdd).toHaveBeenCalledOnce()
  })

  it('"Don\'t add" in the form hands over to the next payment, and the last one hands over nothing', async () => {
    const actions = await show([
      known(A, { merchantRaw: 'BRAND NEW PLACE' }),
      known(B, { merchantRaw: 'OTHER NEW PLACE' }),
    ])
    press('review 1')
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!

    const next = seed.queue!.dontAdd()

    expect(next).toMatchObject({ recommendationId: B })
    expect(showToast.mock.calls[0]![0]).toContain('Dismissed')
    expect(next!.queue!.dontAdd()).toBeUndefined()
  })

  it('reads the clock of the payment, so the toast for a late push shows its own date', async () => {
    const late = known(A, {
      localDate: '2026-12-01',
      occurredAt: pushAt(2026, 12, 1, 10, 41),
      createdAt: arrivedAt(2026, 12, 1, 10, 42),
    })
    await show([late])

    press('add 1')

    expect(showToast.mock.calls[0]![0]).toContain('Tue 1 Dec')
    expect(showToast.mock.calls[0]![0]).toContain('Dec budget')
  })
})

describe('a card linked from the form', () => {
  const card = { source: 'iberia' as const, digits: '4821' }
  const three = () => [
    known(A, { accountId: null, card }),
    known(B, { accountId: null, card }),
    known(C, { accountId: null, card }),
  ]

  it('asks about the card, then after it is linked all three payments from it are ready for one tap', async () => {
    vi.mocked(cardsApi.linkCard).mockResolvedValue(undefined)
    const actions = await show(three())
    expect(['1', '2', '3'].map((n) => screen.getByTestId(`ready-${n}`).textContent)).toEqual([
      'review:none',
      'review:none',
      'review:none',
    ])
    press('review 1')
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!
    expect(seed.card).toMatchObject({ ...card, answer: { accountId: null, remember: true } })

    // The read that follows the link has not come back yet, so the payments take the account from what was just linked.
    vi.mocked(api.fetchRecommendations).mockImplementation(() => new Promise(() => undefined))
    await act(async () => void (await seed.card!.remember(2)))

    expect(cardsApi.linkCard).toHaveBeenCalledWith('iberia', '4821', 2)
    expect(['1', '2', '3'].map((n) => screen.getByTestId(`ready-${n}`).textContent)).toEqual([
      'ready',
      'ready',
      'ready',
    ])
  })

  it('keeps the account when the read that follows brings the server own rows', async () => {
    vi.mocked(cardsApi.linkCard).mockResolvedValue(undefined)
    const actions = await show(three())
    press('review 1')
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!
    vi.mocked(api.fetchRecommendations).mockResolvedValue(page(...three().map((r) => ({ ...r, accountId: 2 }))))

    await act(async () => void (await seed.card!.remember(2)))
    await tick(0)

    expect(['1', '2', '3'].map((n) => screen.getByTestId(`ready-${n}`).textContent)).toEqual([
      'ready',
      'ready',
      'ready',
    ])
  })

  it('says why, without showing a toast of its own, when the card cannot be remembered', async () => {
    vi.mocked(cardsApi.linkCard).mockRejectedValue(
      new Error('You already have the most card links allowed. Remove one first.'),
    )
    const actions = await show([known(A, { accountId: null, card })])
    press('review 1')
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!

    let why: string | null = null
    await act(async () => void (why = await seed.card!.remember(2)))

    expect(why).toBe(
      'The payment was added, but this number could not be remembered: You already have the most card links allowed. Remove one first.',
    )
    expect(showToast).not.toHaveBeenCalled()
  })

  it('says something plain when the failure is not an Error', async () => {
    vi.mocked(cardsApi.linkCard).mockRejectedValue('boom')
    const actions = await show([known(A, { accountId: null, card })])
    press('review 1')
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!

    let why: string | null = null
    await act(async () => void (why = await seed.card!.remember(2)))

    expect(why).toBe('The payment was added, but this number could not be remembered: something went wrong')
  })

  it('asks nothing for a payment whose account is known or that showed no card', async () => {
    const actions = await show([known(A, { accountId: 1, card }), known(B, { accountId: null, card: null })])

    press('review 1')
    press('review 2')

    for (const call of vi.mocked(actions!.onAdd).mock.calls) expect(call[0]!.card).toBeUndefined()
  })
})

describe('the Home Screen icon', () => {
  const nav = navigator
  let setAppBadge: ReturnType<typeof vi.fn>
  let clearAppBadge: ReturnType<typeof vi.fn>
  beforeEach(() => {
    setAppBadge = vi.fn().mockResolvedValue(undefined)
    clearAppBadge = vi.fn().mockResolvedValue(undefined)
    Object.assign(nav, { setAppBadge, clearAppBadge })
  })
  afterEach(() => {
    Reflect.deleteProperty(nav, 'setAppBadge')
    Reflect.deleteProperty(nav, 'clearAppBadge')
  })

  it('shows the count the app shows, and follows it as payments are decided and undone', async () => {
    await show([known(A), known(B), known(C)])
    expect(setAppBadge).toHaveBeenLastCalledWith(3)

    press('skip 1')
    expect(screen.getByTestId('count')).toHaveTextContent('2')
    expect(setAppBadge).toHaveBeenLastCalledWith(2)
  })

  it('writes the number once per change, not on a render that changes nothing', async () => {
    await show([known(A), known(B), known(C)])
    expect(setAppBadge).toHaveBeenCalledOnce()

    // Opening a row re-renders the provider with the same count.
    press('review 1')
    await tick(0)
    expect(setAppBadge).toHaveBeenCalledOnce()

    press('skip 2')
    expect(setAppBadge).toHaveBeenCalledTimes(2)
    expect(setAppBadge).toHaveBeenLastCalledWith(2)
  })

  it('writes the number again once for each read that lands, even with the count the same', async () => {
    await show([known(A), known(B), known(C)])
    expect(setAppBadge).toHaveBeenCalledOnce()

    // Say a push set the icon from the server's count in between: the next read puts the app's number back.
    setAppBadge.mockClear()
    act(() => api.reloadRecommendations())
    await tick(0)

    expect(setAppBadge).toHaveBeenCalledExactlyOnceWith(3)
  })

  it('clears the icon when nothing is left to review', async () => {
    await show([known(A)])
    press('skip 1')
    expect(clearAppBadge).toHaveBeenCalled()
  })

  it('leaves the icon alone until the list has been read', async () => {
    vi.mocked(api.fetchRecommendations).mockReturnValue(new Promise(() => {}))
    render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <ToastContext.Provider value={{ showToast, dismissToast }}>
          <ReviewProvider model={model} actions={undefined}>
            <Probe />
          </ReviewProvider>
        </ToastContext.Provider>
      </MoneyFormatProvider>,
    )
    await tick(0)
    expect(setAppBadge).not.toHaveBeenCalled()
    expect(clearAppBadge).not.toHaveBeenCalled()
  })
})

describe('Never recommend a wording', () => {
  const wording = { templateId: 't1', skeleton: 'card used <N> <C> at <M>', accepts: 0 }
  const pressNever = async () => {
    const actions = await show([known(A, { wording }), known(B, { wording })])
    press('review 1')
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0]!
    let next: ReturnType<NonNullable<NonNullable<typeof seed.queue>['mute']>['mute']>
    act(() => void (next = seed.queue!.mute!.mute(false)))
    return next!
  }
  const toast = () => showToast.mock.calls[0] as [string, string, { onAction: () => void }]

  it('takes that payment alone off the list, and sends after the undo window', async () => {
    vi.mocked(decisions.muteWording).mockResolvedValue(undefined)
    expect((await pressNever())?.recommendationId).toBe(B)

    expect(toast()[0]).toBe('Dismissed \u00b7 Cafe Example\nNew notifications worded like this will not show up.')
    expect(screen.queryByTestId(A)).not.toBeInTheDocument()
    expect(screen.getByTestId(B)).toBeInTheDocument()
    expect(decisions.muteWording).not.toHaveBeenCalled()
    await tick(UNDO_MS)
    expect(vi.mocked(decisions.muteWording).mock.calls).toEqual([['t1', A, false]])
    expect(decisions.dismissRecommendation).not.toHaveBeenCalled()
  })

  it('Undo brings the payment back and mutes nothing', async () => {
    await pressNever()
    act(() => toast()[2].onAction())
    await tick(UNDO_MS * 2)

    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(decisions.muteWording).not.toHaveBeenCalled()
  })

  it('puts the payment back with the reason when the send fails', async () => {
    vi.mocked(decisions.muteWording).mockRejectedValue(new Error('Request failed (500)'))
    await pressNever()
    await tick(UNDO_MS)

    expect(screen.getByTestId(A)).toHaveTextContent('Request failed (500)')
    // Read again, in case it was refused for an out-of-date count.
    expect(api.fetchRecommendations).toHaveBeenCalledTimes(2)
  })
})

describe('a payment the bank announced for a day still to come', () => {
  const nav = navigator
  let setAppBadge: ReturnType<typeof vi.fn>
  beforeEach(() => {
    // The evening of Tue 10 Nov on this device. The announcement came then, for Sat 14 Nov.
    vi.setSystemTime(new Date(2026, 10, 10, 21, 0))
    setAppBadge = vi.fn().mockResolvedValue(undefined)
    Object.assign(nav, { setAppBadge, clearAppBadge: vi.fn().mockResolvedValue(undefined) })
  })
  afterEach(() => {
    Reflect.deleteProperty(nav, 'setAppBadge')
    Reflect.deleteProperty(nav, 'clearAppBadge')
  })
  const announced = (id: string) =>
    known(id, { localDate: '2026-11-14', occurredAt: pushAt(2026, 11, 10, 20, 15), createdAt: arrivedAt(2026, 11, 10) })

  it('is listed and never added by a tap, but left out of the number and the icon', async () => {
    await show([known(A), announced(B)], false, { openCount: 2, dueCount: 1 })
    expect(screen.getByTestId(B)).toBeInTheDocument()
    expect(screen.getByTestId('ready-2')).toHaveTextContent('review')
    expect([screen.getByTestId('count').textContent, screen.getByTestId('listed').textContent]).toEqual(['1', '2'])
    expect(setAppBadge).toHaveBeenLastCalledWith(1)
  })

  it('takes nothing off the number when it is decided, and one when a counted payment is', async () => {
    await show([known(A), announced(B), known(C)], false, { openCount: 3, dueCount: 2 })

    press('skip 2')
    expect([screen.getByTestId('count').textContent, screen.getByTestId('listed').textContent]).toEqual(['2', '2'])
    press('skip 1')
    expect([screen.getByTestId('count').textContent, screen.getByTestId('listed').textContent]).toEqual(['1', '1'])
    expect(setAppBadge).toHaveBeenLastCalledWith(1)

    // Once the undo window passes the rows are dropped, and the number stays where it was.
    vi.mocked(api.fetchRecommendations).mockResolvedValue({ ...page(known(C)), openCount: 1, dueCount: 1 })
    await tick(UNDO_MS)
    expect([screen.getByTestId('count').textContent, screen.getByTestId('listed').textContent]).toEqual(['1', '1'])
  })

  it('counts every one when the server says only how many are open', async () => {
    await show([known(A), announced(B)])
    expect(screen.getByTestId('count')).toHaveTextContent('2')
  })

  it('counts from its day on, on this device’s clock', async () => {
    vi.setSystemTime(new Date(2026, 10, 14, 0, 1))
    await show([known(A), announced(B), known(C)], false, { openCount: 3, dueCount: 3 })
    press('skip 2')
    expect(screen.getByTestId('count')).toHaveTextContent('2')
  })

  describe('across midnight, with no new read', () => {
    // Read at 23:58 on Fri 13 Nov: an ordinary payment, and one the bank announced that evening for Sat 14 Nov.
    const tomorrow = (id: string) =>
      known(id, {
        localDate: '2026-11-14',
        occurredAt: pushAt(2026, 11, 13, 20, 15),
        createdAt: arrivedAt(2026, 11, 13, 20, 15),
      })
    const numbers = () => [screen.getByTestId('count').textContent, screen.getByTestId('listed').textContent]
    beforeEach(() => vi.setSystemTime(new Date(2026, 10, 13, 23, 58)))
    // Every later read fails, as on a phone with no connection, so only the device can move the number.
    const offline = () => vi.mocked(api.fetchRecommendations).mockRejectedValue(new Error('Offline'))

    it('counts the payment from midnight with the app left open', async () => {
      await show([known(A), tomorrow(B)], false, { openCount: 2, dueCount: 1 })
      expect(numbers()).toEqual(['1', '2'])
      expect(setAppBadge).toHaveBeenLastCalledWith(1)
      offline()

      await tick(60_000)
      expect(numbers()).toEqual(['1', '2'])
      await tick(4 * 60_000)
      expect(numbers()).toEqual(['2', '2'])
      expect(setAppBadge).toHaveBeenLastCalledWith(2)
    })

    it('takes only that payment off the number when it is dismissed after midnight', async () => {
      await show([known(A), tomorrow(B)], false, { openCount: 2, dueCount: 1 })
      offline()
      await tick(5 * 60_000)

      press('skip 2')
      expect(numbers()).toEqual(['1', '1'])
      expect(setAppBadge).toHaveBeenLastCalledWith(1)
      // Once the undo window passes the row is dropped, and the payment still waiting keeps its place in the number.
      await tick(UNDO_MS)
      expect(numbers()).toEqual(['1', '1'])
      expect(setAppBadge).toHaveBeenLastCalledWith(1)
    })

    it('counts it when the app comes back in the morning, though no timer ran overnight', async () => {
      await show([known(A), tomorrow(B)], false, { openCount: 2, dueCount: 1 })
      offline()
      // A suspended app runs no timers: the clock moves on and nothing fires.
      vi.setSystemTime(new Date(2026, 10, 14, 7, 30))
      expect(numbers()).toEqual(['1', '2'])

      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      expect(numbers()).toEqual(['2', '2'])
      expect(setAppBadge).toHaveBeenLastCalledWith(2)
    })

    it('reads the list again once the day has changed, for payments not loaded yet', async () => {
      await show([known(A), tomorrow(B)], false, { openCount: 2, dueCount: 1 })
      expect(api.fetchRecommendations).toHaveBeenCalledTimes(1)
      await tick(5 * 60_000)
      expect(api.fetchRecommendations).toHaveBeenCalledTimes(2)
    })
  })
})
