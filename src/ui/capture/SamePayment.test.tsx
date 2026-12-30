import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '#src/data/apiClient.ts'
import * as decisions from '#src/data/recommendationDecisionsApi.ts'
import * as api from '#src/data/recommendationsApi.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { askedAgainst, askedTogether, makeRecommendation, makeReviewModel, pushAt } from '#src/testing/reviewKit.ts'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastProvider } from '../hooks/ToastProvider'
import ReviewCard from './ReviewCard'
import styles from './ReviewList.module.css'
import { ReviewProvider } from './ReviewProvider'
import { useReviewCore } from './reviewContext'
import { UNDO_MS } from './usePendingAction'

vi.mock('#src/data/recommendationsApi.ts', async (original) => ({
  ...(await original<typeof api>()),
  fetchRecommendations: vi.fn(),
}))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({ answerSame: vi.fn(), dismissRecommendation: vi.fn() }))

const id = (n: number) => `0b0c0d0e-1111-4222-8333-44445555666${n}`
type Rec = api.RecommendationInfo
const makeSuggestion = (over: Partial<NonNullable<Rec['suggestion']>>) => ({
  description: null,
  categoryId: null,
  type: 'expense' as const,
  accountId: 1,
  amountCents: 0,
  sightings: 0,
  settled: false,
  reasons: [],
  ...over,
})
const ALERT = 'Example Bank alert: 39,90 EUR today'
const cardBill = new ApiError('A card bill', 409, { code: 'card-bill' })
const gym = { amountCents: 3990 }

/** The charge of a gym the bank names nowhere, and the card hold of the day before, which names it. Invented data. */
const charge = (over: Partial<Rec> = {}) =>
  makeRecommendation({
    id: id(1),
    ...gym,
    merchantRaw: ALERT,
    localDate: '2026-11-09',
    occurredAt: pushAt(2026, 11, 9, 9, 2),
    suggestion: makeSuggestion({ amountCents: 3990 }),
    ...over,
  })
const hold = (over: Partial<Rec> = {}) =>
  makeRecommendation({
    id: id(2),
    ...gym,
    merchantRaw: 'GIMNASIO EJEMPLO',
    localDate: '2026-11-08',
    occurredAt: pushAt(2026, 11, 8, 19, 40),
    suggestion: makeSuggestion({ amountCents: 3990, description: 'Gym', categoryId: 2, sightings: 4, settled: true }),
    ...over,
  })
const coffee = (over: Partial<Rec> = {}) => makeRecommendation({ id: id(3), ...over })
const LUNCH = { transactionId: 41, description: 'Lunch', date: '2026-11-09', amountCents: 1250, type: 'expense' }

function Card() {
  const core = useReviewCore()
  return core ? <ReviewCard core={core} sheet={false} onSheet={() => {}} /> : null
}

const lists = (...pages: Rec[][]) => {
  const answer = (recs: Rec[]) => ({ recommendations: recs, next: null, openCount: recs.length })
  for (const page of pages.slice(0, -1)) vi.mocked(api.fetchRecommendations).mockResolvedValueOnce(answer(page))
  vi.mocked(api.fetchRecommendations).mockResolvedValue(answer(pages.at(-1)!))
}
const submitRecommendation = vi.fn()

async function show(
  pages: Rec[][],
  canWrite = true,
) {
  lists(...pages)
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <ToastProvider>
        <ReviewProvider
          model={makeReviewModel()}
          actions={canWrite ? makeActions({ submitRecommendation }) : undefined}
        >
          <Card />
        </ReviewProvider>
      </ToastProvider>
    </MoneyFormatProvider>,
  )
  await tick(0)
}
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const rows = () => screen.queryAllByRole('listitem').map((row) => row.textContent)
const question = () => screen.queryByText('Same payment?')
const heading = () => screen.getByRole('heading', { name: /to review/ })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 10, 10, 12))
  localStorage.setItem('exp-review-card', 'open')
  vi.mocked(decisions.answerSame).mockResolvedValue(undefined)
  submitRecommendation.mockResolvedValue(makeTransaction({ id: 50 }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  localStorage.clear()
})

describe('two waiting payments that may be one', () => {
  it.each([
    ['the one that goes listed last', [coffee(), ...askedTogether(charge(), hold())]],
    ['the one that goes listed first', [coffee(), ...askedTogether(charge(), hold()).reverse()]],
  ])('are shown together, the one a yes keeps on top, with %s', async (_name, list) => {
    await show([list])

    const [, top, bottom] = screen.getAllByRole('listitem')
    expect(top).toHaveClass(styles.tieTop!)
    expect(top).toHaveTextContent('Same payment?Keeps the charge of 9 Nov−39,90 € money outMon 9 Nov')
    expect(bottom).toHaveClass(styles.tieBottom!)
    expect(bottom).toHaveTextContent(/^−39,90 € money outSun 8 Nov.*Yes, sameNo, different$/)
    // Adding both would count the money twice, so neither has a one-tap Add.
    for (const row of [top!, bottom!]) expect(within(row).queryByRole('button', { name: /^Add/ })).toBeNull()
    expect(heading()).toHaveAccessibleName(/−52 € going out/)
  })

  it('names the two items on each answer, for a screen reader', async () => {
    await show([askedTogether(charge(), hold())])

    const items = 'Gym of 8 Nov and Unnamed payment of 9 Nov'
    expect(screen.getByRole('button', { name: `Yes, same: ${items}` })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `No, different: ${items}` })).toBeInTheDocument()
  })

  it('yes removes the one it says, at once, and sends one answer after the undo window', async () => {
    await show([askedTogether(charge(), hold()), [charge({ merchantRaw: 'GIMNASIO EJEMPLO' })]])
    const yes = screen.getByRole('button', { name: /^Yes, same/ })

    act(() => {
      fireEvent.click(yes)
      fireEvent.click(yes)
    })

    // The one that stays takes the name of the one that went.
    expect(rows()).toEqual([expect.stringMatching(/Gym/)])
    expect(screen.getByRole('status')).toHaveTextContent('Duplicate removed')
    expect(screen.getByRole('status')).toHaveTextContent('Kept Gym, 9 Nov')
    expect(document.activeElement).toHaveAttribute('data-review-id', id(1))
    await tick(UNDO_MS - 1)
    expect(decisions.answerSame).not.toHaveBeenCalled()
    await tick(1)
    expect(vi.mocked(decisions.answerSame).mock.calls).toEqual([
      [
        id(2),
        true,
        { other: { payment: id(1) }, seen: { amountCents: 3990, text: 'GIMNASIO EJEMPLO', otherText: ALERT } },
      ],
    ])
    expect(rows()).toHaveLength(1)
  })

  it('a yes taken back sends nothing and puts both rows back as they were', async () => {
    await show([askedTogether(charge(), hold())])
    const before = rows()
    press(/^Yes, same/)
    expect(rows()).not.toEqual(before)

    press(/^Undo/)
    await tick(UNDO_MS * 2)

    expect(decisions.answerSame).not.toHaveBeenCalled()
    expect(rows()).toEqual(before)
  })

  it.each([
    ['one has changed', new ApiError('changed', 409), 'One of the two has changed since you saw it.'],
    ['it is a card bill', cardBill, 'This may be a card bill. Answer that first.'],
    ['it never got there', new TypeError('Load failed'), 'It did not reach the server. Answer again.'],
  ])('a yes the server did not take puts both back and says %s', async (_why, error, said) => {
    vi.mocked(decisions.answerSame).mockRejectedValue(error)
    await show([askedTogether(charge(), hold())])
    const before = rows()

    press(/^Yes, same/)
    await tick(UNDO_MS)

    expect(rows()).toEqual(before)
    expect(screen.getByText(/^Answer not saved/)).toHaveTextContent(said)
    // Read again, since something had changed.
    expect(api.fetchRecommendations).toHaveBeenCalledTimes(2)
  })

  it('no keeps both, counts both, and sends which two', async () => {
    const [kept, goes] = askedTogether(charge(), hold())
    await show([
      [kept, goes],
      [
        { ...kept, samePayment: null },
        { ...goes, samePayment: null },
      ],
    ])

    press(/^No, different/)

    expect(question()).toBeNull()
    expect(rows()).toHaveLength(2)
    expect(heading()).toHaveAccessibleName(/^2 to review −80 € going out/)
    expect(screen.getByRole('status')).toHaveTextContent('Kept as two payments')
    await tick(UNDO_MS)
    expect(vi.mocked(decisions.answerSame).mock.calls).toEqual([
      [id(2), false, { other: { payment: id(1) }, seen: expect.anything() as unknown }],
    ])
    expect(question()).toBeNull()
  })

  it('a no taken back asks again, and a payment may be decided while a no about it is held', async () => {
    await show([askedTogether(charge(), hold())])
    press(/^No, different/)
    press(/^Undo/)
    expect(question()).toBeInTheDocument()
    await tick(UNDO_MS)
    expect(decisions.answerSame).not.toHaveBeenCalled()

    press(/^No, different/)
    press(/^Add Gym/)
    expect(rows()).toHaveLength(1)
    await tick(UNDO_MS)
    // The answer first: it is what lets the payment be added.
    expect(vi.mocked(decisions.answerSame).mock.invocationCallOrder[0]!).toBeLessThan(
      submitRecommendation.mock.invocationCallOrder[0]!,
    )
  })

  it('with the app out of sight, adding one of the two still waits for the answer about them', async () => {
    let answered = () => {}
    vi.mocked(decisions.answerSame).mockReturnValue(new Promise((resolve) => (answered = () => resolve())))
    await show([askedTogether(charge(), hold())])
    press(/^No, different/)
    press(/^Add Gym/)

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    await tick(0)
    expect(decisions.answerSame).toHaveBeenCalledOnce()
    expect(submitRecommendation).not.toHaveBeenCalled()
    act(() => answered())
    await tick(0)
    expect(submitRecommendation).toHaveBeenCalledOnce()
  })

  it('the rest of a double tap on an answer presses nothing that came up under it', async () => {
    await show([[...askedTogether(charge(), hold()), coffee()]])
    const at = { clientX: 60, clientY: 200 }
    fireEvent.click(screen.getByRole('button', { name: /^Yes, same/ }), { ...at, detail: 1 })
    fireEvent.click(screen.getByRole('button', { name: /^Add Cafe/ }), { ...at, detail: 2 })

    expect(rows()).toHaveLength(2)
  })

  it('two said to be different stay where they are, with another payment between them by date', async () => {
    const between = coffee({ localDate: '2026-11-09', occurredAt: pushAt(2026, 11, 9, 1) })
    const [kept, goes] = askedTogether(charge(), hold())
    await show([[kept, between, goes]])
    const order = () => [...document.querySelectorAll<HTMLElement>('[data-review-id]')].map((r) => r.dataset.reviewId)
    expect(order()).toEqual([id(1), id(2), id(3)])

    press(/^No, different/)
    await tick(UNDO_MS)

    expect(order()).toEqual([id(1), id(2), id(3)])
  })

  it('asks the next question about a payment once the answer is in', async () => {
    const [kept, goes] = askedTogether(charge(), hold())
    const coaching = { ...LUNCH, description: 'Coaching', amountCents: 3990 }
    await show([
      [kept, goes],
      [
        { ...kept, samePayment: askedAgainst(coaching) },
        { ...goes, samePayment: null },
      ],
    ])

    press(/^No, different/)
    expect(question()).toBeNull()
    await tick(UNDO_MS)

    expect(screen.getByText('Keeps your entry Coaching')).toBeInTheDocument()
    expect(screen.getAllByText('Same payment?')).toHaveLength(1)
  })

  it('asks nothing once the other one has been decided', async () => {
    await show([[coffee(), ...askedTogether(charge(), hold({ suggestion: null }))]])
    vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: [], next: null, openCount: 0 })
    const [kept] = askedTogether(charge(), hold())
    vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: [kept], next: null, openCount: 1 })
    act(() => api.announceRecommendationsChanged())
    await tick(0)

    expect(rows()).toHaveLength(1)
    expect(question()).toBeNull()
    expect(screen.queryByRole('button', { name: /^Yes, same/ })).toBeNull()
  })

  it('a yes leaves the payment that stays with nothing asked about it, so one tap adds it at once', async () => {
    const [kept, goes] = askedTogether(hold(), charge())
    await show([[kept, goes]])
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull()

    press(/^Yes, same/)

    expect(screen.getByRole('button', { name: /^Add Gym/ })).toBeInTheDocument()
    expect(decisions.answerSame).not.toHaveBeenCalled()
  })

  it('a yes leaves a refund learned from its wording to be looked at, however well its shop is known', async () => {
    const known = { description: 'Gym', categoryId: 2, sightings: 4, settled: true }
    const refund = makeSuggestion({ amountCents: 3990, type: 'refund', ...known })
    const [kept, goes] = askedTogether(hold({ suggestion: refund }), charge())
    await show([[kept, goes]])

    press(/^Yes, same/)

    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Review Gym/ })).toHaveAccessibleDescription('Is it a refund?')
  })

  it('never shows one of the two without the other, where the card stops', async () => {
    const before = [3, 4, 5, 6].map((n) => coffee({ id: id(n) }))
    const after = [7, 8].map((n) => coffee({ id: id(n), localDate: '2026-11-07', occurredAt: pushAt(2026, 11, 7) }))
    await show([[...before, ...askedTogether(charge(), hold()), ...after]])

    expect(rows()).toHaveLength(6)
    expect(question()).toBeInTheDocument()
  })
})

describe('which of the two stays', () => {
  const same = (over: Partial<Rec> = {}) => ({
    localDate: '2026-11-09',
    occurredAt: pushAt(2026, 11, 9, 7, 5),
    ...over,
  })
  const announced = { localDate: '2026-11-09', occurredAt: pushAt(2026, 11, 5, 10, 2) }
  it.each<[string, Rec[], string]>([
    ['the later of two days', askedTogether(charge(), hold()), 'Keeps the charge of 9 Nov'],
    ['the earlier of two days', askedTogether(hold(), charge()), 'Keeps the charge of 8 Nov'],
    ['one of two on a day, by its time', askedTogether(charge(), hold(same())), 'Keeps the charge of 9 Nov, 09:02'],
    [
      'the charge of a bill announced for that day',
      askedTogether(charge(), hold(announced)),
      'Keeps the charge of 9 Nov',
    ],
    [
      'money received',
      askedTogether(
        charge({ suggestedType: 'income', suggestion: null }),
        hold({ suggestedType: 'income', suggestion: null }),
      ),
      'Keeps the payment of 9 Nov',
    ],
    ['an entry already in the app', [coffee({ samePayment: askedAgainst(LUNCH) })], 'Keeps your entry Lunch'],
  ])('is named before the answer: %s', async (_name, list, line) => {
    await show([list])

    expect(question()!.parentElement).toHaveTextContent(`Same payment?${line}`)
    expect(screen.getByText(line)).toBeInTheDocument()
  })

  it('shows each row what the line names: the time on a shared day, as the line does', async () => {
    await show([askedTogether(charge(), hold(same()))])
    expect(rows()).toEqual([expect.stringContaining('money out09:02'), expect.stringContaining('money out07:05')])
  })

  it('says which row is the notice of a bill', async () => {
    await show([askedTogether(charge(), hold(announced))])
    expect(rows()[1]).toContain('money outThu 5 Nov')
  })
})

describe('a payment that may be an entry already in the app', () => {
  it('shows the entry as added, with no button of its own, and no one-tap Add on the payment', async () => {
    await show([[coffee({ samePayment: askedAgainst(LUNCH) })]])
    const row = screen.getByRole('listitem')

    expect(row).toHaveClass(styles.tieAlone!)
    expect(row).toHaveTextContent('−12,50 €Mon 9 NovLunchAlready added')
    expect(
      within(row)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Cafe Example', 'Yes, same', 'No, different'])
  })

  it('yes removes the payment, and names the entry kept', async () => {
    await show([[coffee({ samePayment: askedAgainst(LUNCH) }), charge()], [charge()]])

    press(/^Yes, same: Cafe Example of 10 Nov and your entry Lunch/)

    expect(rows()).toEqual([expect.stringContaining('−39,90')])
    expect(screen.getByRole('status')).toHaveTextContent('Kept Lunch, 9 Nov')
    await tick(UNDO_MS)
    expect(vi.mocked(decisions.answerSame).mock.calls).toEqual([
      [
        id(3),
        true,
        { other: { entry: 41 }, seen: { amountCents: 1250, text: 'CAFE EXAMPLE 0042', otherText: 'Lunch' } },
      ],
    ])
  })

  it('a one-tap Add the server refused for an entry asks about it, and the answer is about that row', async () => {
    submitRecommendation.mockRejectedValueOnce(
      new api.PossibleDuplicateError(LUNCH, { date: '2026-11-10', type: 'expense', amountCents: 1250 }),
    )
    await show([[coffee()]])
    press(/^Add Cafe Example/)
    await tick(UNDO_MS)

    expect(screen.getByText('Keeps your entry Lunch')).toBeInTheDocument()
    press(/^No, different/)
    await tick(UNDO_MS)
    expect(vi.mocked(decisions.answerSame).mock.calls[0]![2]).toMatchObject({
      other: { entry: 41 },
      saved: { date: '2026-11-10', type: 'expense', amountCents: 1250 },
    })
  })
})

it('a saved copy shows the question with nothing to press', async () => {
  await show([[...askedTogether(charge(), hold()), coffee({ samePayment: askedAgainst(LUNCH) })]], false)

  expect(screen.getAllByText('Same payment?')).toHaveLength(2)
  expect(screen.queryByText(/^Keeps/)).toBeNull()
  expect(within(screen.getByRole('list')).queryByRole('button')).toBeNull()
})
