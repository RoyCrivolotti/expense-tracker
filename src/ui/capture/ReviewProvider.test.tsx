import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as cardsApi from '#src/data/captureCardsApi.ts'
import * as decisions from '#src/data/recommendationDecisionsApi.ts'
import * as api from '#src/data/recommendationsApi.ts'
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
  dismissDuplicateRecommendation: vi.fn(),
  linkRecommendation: vi.fn(),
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
          <button onClick={() => r.dismissDuplicate(v)}>dismiss {v.rec.id.slice(-1)}</button>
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
) {
  const actions: ExpenseActions | undefined = readOnly
    ? undefined
    : makeActions({ submitRecommendation: vi.fn().mockResolvedValue(makeTransaction({ id: 50 })) })
  vi.mocked(api.fetchRecommendations).mockResolvedValue(page(...recs))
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
  vi.mocked(decisions.dismissDuplicateRecommendation).mockResolvedValue(undefined)
  vi.mocked(decisions.linkRecommendation).mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  showToast.mockReset()
  dismissToast.mockReset()
})

describe('one tap', () => {
  it('hides the row at once, sends nothing for five seconds, then sends exactly what the toast said', async () => {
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
    expect(options).toEqual({ holdMs: UNDO_MS, key: `review:${A}`, keepOnTap: true })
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

  it('sends the earlier action the moment a new one starts, and Undo then covers only the new one', async () => {
    const actions = await show([known(A), known(B)])
    press('add 1')

    press('skip 2')
    expect(actions!.submitRecommendation).toHaveBeenCalledOnce()
    const undo = showToast.mock.calls[1]![2] as { onAction: () => void }
    act(() => undo.onAction())
    await tick(UNDO_MS * 2)

    expect(decisions.dismissRecommendation).not.toHaveBeenCalled()
    expect(screen.getByTestId(B)).toBeInTheDocument()
  })

  it('puts the row back with the reason when the server refuses, and says so', async () => {
    const actions = await show([known(A)])
    vi.mocked(actions!.submitRecommendation!).mockRejectedValue(new Error('This recommendation was already decided'))

    press('add 1')
    await tick(UNDO_MS)

    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(screen.getByText('This recommendation was already decided')).toBeInTheDocument()
    expect(showToast).toHaveBeenLastCalledWith("Couldn't add Cafe Example. It is back in the list.", 'error')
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

  it('does not let an earlier action that fails replace the Undo of the newer one it made way for', async () => {
    const actions = await show([known(A), known(B)])
    vi.mocked(actions!.submitRecommendation!).mockRejectedValue(new Error('Request failed (500)'))
    press('add 1')

    press('skip 2')
    await tick(0)

    expect(screen.getByText('Request failed (500)')).toBeInTheDocument()
    expect(showToast.mock.calls.map((c) => (c as unknown[])[1])).toEqual(['success', 'success'])
    const undo = showToast.mock.calls[1]![2] as { onAction: () => void }
    act(() => undo.onAction())
    expect(screen.getByTestId(B)).toBeInTheDocument()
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
    press('dismiss 1')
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

describe('Dismiss duplicate, for a bill that waits twice', () => {
  /** A bill of 62,15 the bank announced on the 19th for the 23rd, and the charge it reported on the 23rd. */
  const bill = { amountCents: 6215, localDate: '2026-11-23', merchantRaw: 'EXAMPLE UTILITY' }
  const notice = known(A, { ...bill, occurredAt: pushAt(2026, 11, 19, 10, 2) })
  const charge = known(B, { ...bill, occurredAt: pushAt(2026, 11, 23, 8, 10) })
  const other = known(C, { localDate: '2026-11-20', occurredAt: pushAt(2026, 11, 20) })

  it.each([
    ['the charge first', [charge, notice, other]],
    ['the announcement first', [notice, other, charge]],
  ])('removes the announcement and nothing else, with %s in the list', async (_order, listed) => {
    await show(listed)

    press('dismiss 2')

    expect(screen.queryByTestId(A)).not.toBeInTheDocument()
    expect(screen.getByTestId(B)).toBeInTheDocument()
    expect(screen.getByTestId(C)).toBeInTheDocument()
    expect(screen.getByTestId('count')).toHaveTextContent('2')
    expect(decisions.dismissDuplicateRecommendation).not.toHaveBeenCalled()
    await tick(UNDO_MS)
    // As the duplicate of the charge, never as a plain dismissal, which would count against the bank's wording.
    expect(decisions.dismissDuplicateRecommendation).toHaveBeenCalledExactlyOnceWith(A, B)
    expect(decisions.dismissRecommendation).not.toHaveBeenCalled()
    expect(screen.getByTestId(B)).toBeInTheDocument()
  })

  it('removes the announcement whichever of the two rows it is pressed on', async () => {
    await show([charge, notice])

    press('dismiss 1')
    await tick(UNDO_MS)

    expect(decisions.dismissDuplicateRecommendation).toHaveBeenCalledExactlyOnceWith(A, B)
    expect(screen.getByTestId(B)).toBeInTheDocument()
  })

  it('offers Undo in the usual bar, which puts the announcement back and sends nothing', async () => {
    await show([charge, notice])

    press('dismiss 2')
    const [text, tone, action] = showToast.mock.calls[0] as [string, string, { label: string; onAction: () => void }]
    expect(text).toMatch(/^Duplicate removed\n/)
    expect([tone, action.label]).toEqual(['success', 'Undo'])
    act(() => action.onAction())
    await tick(UNDO_MS)

    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(screen.getByTestId('count')).toHaveTextContent('2')
    expect(decisions.dismissDuplicateRecommendation).not.toHaveBeenCalled()
  })

  it('does nothing for a payment that is in no pair', async () => {
    await show([charge, other])

    press('dismiss 2')
    press('dismiss 3')
    await tick(UNDO_MS)

    expect(decisions.dismissDuplicateRecommendation).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
  })

  it('counts the bill once in the totals while both wait, and still once after the announcement goes', async () => {
    await show([charge, notice, other])
    expect(screen.getByTestId('out')).toHaveTextContent(String(6215 + 1250))

    press('dismiss 2')

    expect(screen.getByTestId('out')).toHaveTextContent(String(6215 + 1250))
    await tick(UNDO_MS)
  })
})

describe('Dismiss duplicate names the charge after its announcement', () => {
  /** A bill of 47,30 announced on the 19th for the 23rd, under a merchant; its charge, a balance notice with no name. */
  const bill = { amountCents: 4730, localDate: '2026-11-23' }
  const SUGGESTED = {
    type: 'expense' as const,
    accountId: 1,
    amountCents: 4730,
    sightings: 0,
    settled: false,
    reasons: [],
  }
  const notice = (over: Partial<api.RecommendationInfo> = {}) =>
    known(A, { ...bill, merchantRaw: 'INVENTED WATER CO', occurredAt: pushAt(2026, 11, 19, 10, 2), ...over })
  const charge = (over: Partial<api.RecommendationInfo> = {}) =>
    known(B, {
      ...bill,
      merchantRaw: 'A movement of -47,30 EUR on account **0042',
      occurredAt: pushAt(2026, 11, 23, 8, 10),
      ...over,
    })

  it('names the charge at the press, keeps it once sent, and sends the announcement as its duplicate', async () => {
    await show([charge(), notice()])
    expect(screen.getByTestId('name-2')).toHaveTextContent('Unnamed')

    press('dismiss 2')

    expect(screen.getByTestId('name-2')).toHaveTextContent('INVENTED WATER CO|')
    await tick(UNDO_MS)
    expect(decisions.dismissDuplicateRecommendation).toHaveBeenCalledExactlyOnceWith(A, B)
    expect(screen.getByTestId('name-2')).toHaveTextContent('INVENTED WATER CO|')
  })

  it('shows the server’s own text once a read brings it, not the one held from the press', async () => {
    await show([charge(), notice()])
    press('dismiss 1')
    await tick(UNDO_MS)

    vi.mocked(api.fetchRecommendations).mockResolvedValue(page(charge({ merchantRaw: 'NAME FROM SERVER' })))
    act(() => api.reloadRecommendations())
    await tick(0)

    expect(screen.getByTestId('name-2')).toHaveTextContent('NAME FROM SERVER|')
  })

  it('gives the charge the description and category the person gave the merchant', async () => {
    const own = { ...SUGGESTED, description: null, categoryId: null }
    const theirs = { ...SUGGESTED, description: 'Water', categoryId: 2, sightings: 3, settled: true }
    await show([charge({ suggestion: own }), notice({ suggestion: theirs })])

    press('dismiss 1')

    expect(screen.getByTestId('name-2')).toHaveTextContent('Water|Groceries')
    await tick(UNDO_MS)
  })

  it('puts the charge back as it was on Undo, with the announcement', async () => {
    await show([charge(), notice()])

    press('dismiss 1')
    const [, , action] = showToast.mock.calls[0] as [string, string, { onAction: () => void }]
    act(() => action.onAction())
    await tick(UNDO_MS)

    expect(screen.getByTestId('name-2')).toHaveTextContent('Unnamed')
    expect(screen.getByTestId(A)).toBeInTheDocument()
    expect(decisions.dismissDuplicateRecommendation).not.toHaveBeenCalled()
  })

  it('puts the charge back as it was when the server refuses', async () => {
    vi.mocked(decisions.dismissDuplicateRecommendation).mockRejectedValue(new Error('Request failed (500)'))
    await show([charge(), notice()])

    press('dismiss 1')
    await tick(UNDO_MS)

    expect(screen.getByTestId('name-2')).toHaveTextContent('Unnamed')
    expect(screen.getByTestId(A)).toBeInTheDocument()
  })

  it('keeps a name the charge has of its own', async () => {
    await show([charge({ merchantRaw: 'OWN NAME SHOP' }), notice()])

    press('dismiss 1')

    expect(screen.getByTestId('name-2')).toHaveTextContent('OWN NAME SHOP|')
    await tick(UNDO_MS)
  })

  it('leaves the charge unnamed when the announcement names no merchant either', async () => {
    await show([charge(), notice({ merchantRaw: 'A bill of 47,30 EUR will be charged on 23/11' })])

    press('dismiss 1')

    expect(screen.getByTestId('name-2')).toHaveTextContent('Unnamed')
    await tick(UNDO_MS)
    expect(decisions.dismissDuplicateRecommendation).toHaveBeenCalledExactlyOnceWith(A, B)
  })

  it('adds the charge under the name, after the duplicate has gone', async () => {
    const actions = await show([charge(), notice()])

    press('dismiss 1')
    press('review 2')

    expect(decisions.dismissDuplicateRecommendation).toHaveBeenCalledExactlyOnceWith(A, B)
    const seed = vi.mocked(actions!.onAdd).mock.calls[0]![0] as { description?: string }
    expect(JSON.stringify(seed)).toContain('INVENTED WATER CO')
  })

  it('then dismisses the charge too, after sending the announcement as its duplicate', async () => {
    await show([charge(), notice()])

    press('dismiss 1')
    press('skip 2')
    await tick(UNDO_MS)

    expect(decisions.dismissDuplicateRecommendation).toHaveBeenCalledExactlyOnceWith(A, B)
    expect(decisions.dismissRecommendation).toHaveBeenCalledExactlyOnceWith(B)
    expect(screen.queryByTestId(B)).not.toBeInTheDocument()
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
      'The payment was added, but this card could not be remembered: You already have the most card links allowed. Remove one first.',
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

    expect(why).toBe('The payment was added, but this card could not be remembered: something went wrong')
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
