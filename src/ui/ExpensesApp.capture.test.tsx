import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as cardsApi from '../data/captureCardsApi'
import * as decisionsApi from '../data/recommendationDecisionsApi'
import * as api from '../data/recommendationsApi'
import { allGroupsGranted } from '../domain/accessGroups'
import type { ExpenseDataset } from '../types'
import { appSource } from '../testing/appSource'
import { makeDataset, makeTransaction } from '../testing/factories'
import { askedAgainst, askedTogether, makeRecommendation, makeReviewModel } from '../testing/reviewKit'
import { ExpensesApp } from './ExpensesApp'
import { setMotionDisabledForTests } from './hooks/motion'
import { ToastProvider } from './hooks/ToastProvider'
import { UNDO_MS } from './capture/usePendingAction'
import { RETURN_THROTTLE_MS } from './capture/useReloadOnReturn'

vi.mock('../data/captureCardsApi', async (original) => ({
  ...(await original<typeof cardsApi>()),
  fetchCardLinks: vi.fn(),
  linkCard: vi.fn(),
}))
vi.mock('../data/recommendationDecisionsApi', () => ({
  dismissRecommendation: vi.fn(),
  answerSame: vi.fn(),
  muteWording: vi.fn(),
}))
vi.mock('../data/recommendationsApi', async (original) => ({
  ...(await original<typeof api>()),
  fetchRecommendations: vi.fn(),
  submitRecommendation: vi.fn(),
}))

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

const dataset: ExpenseDataset = makeDataset({
  ...makeReviewModel().dataset,
  transactions: [...makeReviewModel().dataset.transactions],
})
const KNOWN = '0b0c0d0e-1111-4222-8333-444455556661'
const NEW = '0b0c0d0e-1111-4222-8333-444455556662'
const known = makeRecommendation({ id: KNOWN })
const unknown = makeRecommendation({
  id: NEW,
  merchantRaw: 'BRAND NEW PLACE',
  amountCents: 800,
  localDate: '2026-11-09',
})

const open = () =>
  render(
    <ToastProvider>
      <ExpensesApp source={appSource(dataset)} hubGrants={allGroupsGranted()} />
    </ToastProvider>,
  )

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('exp-review-card', 'open')
  setMotionDisabledForTests(true)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: [known, unknown], next: null, openCount: 2 })
  vi.mocked(api.submitRecommendation).mockImplementation(() =>
    Promise.resolve(makeTransaction({ id: 77, description: 'Cafe Example', accountId: 1, categoryId: 1 })),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

/** Picks the first real category: a payment with no suggestion opens on "Pick a category". */
function chooseCategory(form: HTMLElement) {
  const select = within(form).getByLabelText<HTMLSelectElement>('Category')
  fireEvent.change(select, { target: { value: select.options[1]!.value } })
}

// The form and the parts it waits for are chunks. Loaded here, the first form to open takes as long as any later one.
beforeAll(() =>
  Promise.all([
    import('./components/TransactionModalReady'),
    import('./capture/CardBillBlock'),
    import('./capture/CardQuestion'),
    import('./capture/MuteWording'),
    import('./capture/NameChoice'),
    import('./capture/SameBlock'),
    import('./capture/SeedIntro'),
    import('./capture/SeriesChoice'),
  ]),
)

describe('payments to review on the Dashboard', () => {
  it('shows no card and no badge when nothing is open', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: [], next: null, openCount: 0 })
    open()

    await screen.findByText('Income')
    await waitFor(() => expect(api.fetchRecommendations).toHaveBeenCalled())
    // Give the card's lazy chunk every chance to mount, so its absence is not a slow import.
    await import('./capture/ReviewCard')
    for (let i = 0; i < 3; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(50)))

    expect(screen.queryByRole('heading', { name: /to review|caught up/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/payments? to review/)).not.toBeInTheDocument()
  })

  it('shows the card at the top and a count on the Dashboard tab, and the Settings badge keeps its own meaning', async () => {
    open()

    expect(await screen.findByRole('heading', { name: /^2 to review/ })).toBeInTheDocument()
    expect(screen.getAllByLabelText('2 payments to review').length).toBeGreaterThan(0)
    expect(screen.queryByLabelText(/pending access requests/)).not.toBeInTheDocument()
  })

  it('shows a payment that arrived while the app was open when the person refreshes', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValueOnce({ recommendations: [known], next: null, openCount: 1 })
    open()
    expect(await screen.findByRole('heading', { name: /^1 to review/ })).toBeInTheDocument()

    // A second payment is captured on the server; the app is not restarted.
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [known, unknown],
      next: null,
      openCount: 2,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))

    expect(await screen.findByRole('heading', { name: /^2 to review/ })).toBeInTheDocument()
  })

  it('"Never recommend…" ends the review view, asks again for a wording added before, and moves to the next payment', async () => {
    const wording = { templateId: 't1', skeleton: 'card used <N> <C> at <M>', accepts: 13 }
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [{ ...known, wording }, unknown],
      next: null,
      openCount: 2,
    })
    open()
    const row = await screen.findByRole('button', { name: /^Review Cafe Example/ })
    // Awaited, because the form waits for its parts as it is drawn.
    await act(() => Promise.resolve(fireEvent.click(row)))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(await within(sheet).findByRole('button', { name: /^Never recommend a transaction/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Never recommend them' }))

    await waitFor(() => expect(within(sheet).queryByText(/New ones will not show up/)).not.toBeInTheDocument())
    expect(within(sheet).queryByRole('button', { name: /^Never recommend/ })).not.toBeInTheDocument()
    expect(decisionsApi.muteWording).not.toHaveBeenCalled()
    await act(async () => void (await vi.advanceTimersByTimeAsync(UNDO_MS)))
    expect(vi.mocked(decisionsApi.muteWording).mock.calls).toEqual([['t1', KNOWN, true]])
  })

  describe('when the app returns to the foreground', () => {
    const comeBack = () => {
      act(() => void vi.advanceTimersByTime(RETURN_THROTTLE_MS))
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
    }
    const reads = () => vi.mocked(api.fetchRecommendations).mock.calls.length

    it('reads the list again', async () => {
      open()
      await screen.findByRole('heading', { name: /^2 to review/ })
      const before = reads()

      comeBack()

      await waitFor(() => expect(reads()).toBe(before + 1))
    })

    it('waits while the add form is open on a payment, and reads once when it closes', async () => {
      open()
      await screen.findByRole('heading', { name: /^2 to review/ })
      fireEvent.click(screen.getByRole('button', { name: /^Review BRAND NEW PLACE/ }))
      const dialog = await screen.findByRole('dialog')
      const before = reads()

      comeBack()
      await act(async () => void (await vi.advanceTimersByTimeAsync(50)))
      expect(reads()).toBe(before)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

      await waitFor(() => expect(reads()).toBe(before + 1))
    })

    it('waits while the queue sheet is open, and reads once when it closes', async () => {
      const seven = [KNOWN, NEW, ...[3, 4, 5, 6, 7].map((n) => `0b0c0d0e-1111-4222-8333-44445555666${n}`)].map((id) =>
        makeRecommendation({ id, merchantRaw: `PLACE ${id.slice(-1)}` }),
      )
      vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: seven, next: null, openCount: 7 })
      open()
      await screen.findByRole('heading', { name: /^7 to review/ })
      fireEvent.click(screen.getByRole('button', { name: /See all/ }))
      const dialog = await screen.findByRole('dialog')
      const before = reads()

      comeBack()
      await act(async () => void (await vi.advanceTimersByTimeAsync(50)))
      expect(reads()).toBe(before)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

      await waitFor(() => expect(reads()).toBe(before + 1))
    })
  })

  it('adds a known merchant with one tap after the undo window, and the count drops', async () => {
    open()
    await screen.findByRole('heading', { name: /^2 to review/ })

    fireEvent.click(screen.getByRole('button', { name: /^Add Cafe Example/ }))

    expect(screen.getByRole('status')).toHaveTextContent('Added · Cafe Example')
    expect(screen.getByRole('status')).toHaveTextContent('Eating out')
    expect(api.submitRecommendation).not.toHaveBeenCalled()
    // The server no longer lists it once it is decided.
    vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: [unknown], next: null, openCount: 1 })
    await act(async () => void (await vi.advanceTimersByTimeAsync(UNDO_MS)))
    expect(api.submitRecommendation).toHaveBeenCalledWith(
      KNOWN,
      expect.objectContaining({ amountCents: 1250, categoryId: 1, accountId: 1, type: 'expense' }),
    )
    expect(await screen.findByRole('heading', { name: /^1 to review/ })).toBeInTheDocument()
  })

  it('takes a one tap back with Undo and sends nothing', async () => {
    open()
    await screen.findByRole('heading', { name: /^2 to review/ })

    fireEvent.click(screen.getByRole('button', { name: /^Add Cafe Example/ }))
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: /^Undo: Added/ }))
    await act(async () => void (await vi.advanceTimersByTimeAsync(UNDO_MS * 2)))

    expect(api.submitRecommendation).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: /^2 to review/ })).toBeInTheDocument()
  })

  it('opens the add form for a payment in doubt, with only what the push said, and saves it through the recommendation', async () => {
    open()
    await screen.findByRole('heading', { name: /^2 to review/ })

    fireEvent.click(screen.getByRole('button', { name: /^Review BRAND NEW PLACE/ }))

    const form = (await screen.findByRole('dialog')).querySelector('form')!
    expect(within(form).getByLabelText(/amount/i)).toHaveValue('8,00')
    expect(within(form).getByLabelText(/^description$/i)).toHaveValue('BRAND NEW PLACE')
    fireEvent.change(within(form).getByLabelText(/^description$/i), { target: { value: 'Bakery' } })
    expect(within(form).getByLabelText('Category')).toHaveDisplayValue('Pick a category')
    chooseCategory(form)
    // The payment before it still waits, so the form goes back to it once this one is added.
    fireEvent.click(within(form).getByRole('button', { name: 'Add and next (1 left)' }))

    await waitFor(() =>
      expect(api.submitRecommendation).toHaveBeenCalledWith(
        NEW,
        expect.objectContaining({ amountCents: 800, description: 'Bakery', date: '2026-11-09' }),
      ),
    )
  })

  it('moves on to the next payment when the form is saved, and ends the queue at the last', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [unknown, makeRecommendation({ id: KNOWN, merchantRaw: 'OTHER NEW PLACE', amountCents: 450 })],
      next: null,
      openCount: 2,
    })
    open()
    await screen.findByRole('heading', { name: /^2 to review/ })

    fireEvent.click(screen.getAllByRole('button', { name: /^Review / })[0]!)
    let form = (await screen.findByRole('dialog')).querySelector('form')!
    expect(within(form).getByRole('button', { name: 'Add and next (1 left)' })).toBeInTheDocument()
    fireEvent.change(within(form).getByLabelText(/^description$/i), { target: { value: 'Bakery' } })
    // Nothing was suggested for the category, so nothing is added under one nobody picked.
    fireEvent.click(within(form).getByRole('button', { name: 'Add and next (1 left)' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent('Choose a category')
    expect(api.submitRecommendation).not.toHaveBeenCalled()
    chooseCategory(form)
    fireEvent.click(within(form).getByRole('button', { name: 'Add and next (1 left)' }))

    await waitFor(() =>
      expect(within(screen.getByRole('dialog').querySelector('form')!).getByLabelText(/amount/i)).toHaveValue('4,50'),
    )
    form = screen.getByRole('dialog').querySelector('form')!
    expect(within(form).getByRole('button', { name: 'Add transaction' })).toBeInTheDocument()
  })

  it('asks which account a new card is, remembers the answer when the payment is saved, and uses it for the payment', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [{ ...unknown, accountId: null, card: { source: 'iberia', digits: '4821' } }],
      next: null,
      openCount: 1,
    })
    vi.mocked(cardsApi.fetchCardLinks).mockResolvedValue({
      cards: [{ source: 'iberia', digitsKind: 'card', digits: '1234', accountId: 2 }],
      waiting: [],
    })
    vi.mocked(cardsApi.linkCard).mockResolvedValue(undefined)
    open()
    fireEvent.click(await screen.findByRole('button', { name: /^Review / }))
    const form = (await screen.findByRole('dialog')).querySelector('form')!

    fireEvent.change(await screen.findByLabelText('Account for the number ending 4821'), { target: { value: '2' } })
    expect(await screen.findByRole('option', { name: 'Travel Credit (also ****1234)' })).toBeInTheDocument()
    chooseCategory(form)
    fireEvent.click(within(form).getByRole('button', { name: 'Add transaction' }))

    await waitFor(() =>
      expect(api.submitRecommendation).toHaveBeenCalledWith(
        NEW,
        expect.objectContaining({ accountId: 2, amountCents: 800 }),
      ),
    )
    expect(cardsApi.linkCard).toHaveBeenCalledWith('iberia', '4821', 2)
    // The card is remembered once the payment is saved, so a failed save leaves no link.
    expect(vi.mocked(api.submitRecommendation).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(cardsApi.linkCard).mock.invocationCallOrder[0]!,
    )
  })

  it('does not let the payment be saved until the card is answered, so the account is never a guess', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [{ ...unknown, accountId: null, card: { source: 'iberia', digits: '4821' } }],
      next: null,
      openCount: 1,
    })
    vi.mocked(cardsApi.fetchCardLinks).mockResolvedValue({ cards: [], waiting: [] })
    open()
    fireEvent.click(await screen.findByRole('button', { name: /^Review / }))
    const form = (await screen.findByRole('dialog')).querySelector('form')!

    expect(within(form).getByLabelText('Account')).toHaveDisplayValue('Pick an account')
    fireEvent.click(within(form).getByRole('button', { name: 'Add transaction' }))

    const question = screen.getByText(/Which account is the number/).closest('fieldset')!
    expect(await within(question).findByRole('alert')).toHaveTextContent(
      'Choose the account for the number ending 4821 first',
    )
    expect(screen.getAllByText('Choose the account for the number ending 4821 first')).toHaveLength(1)
    expect(screen.getByLabelText('Account for the number ending 4821')).toHaveFocus()
    expect(api.submitRecommendation).not.toHaveBeenCalled()
    expect(cardsApi.linkCard).not.toHaveBeenCalled()
  })

  it('still says why nothing was saved when the installment view is open and the question is not on screen', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [{ ...unknown, accountId: null, card: { source: 'iberia', digits: '4821' } }],
      next: null,
      openCount: 1,
    })
    vi.mocked(cardsApi.fetchCardLinks).mockResolvedValue({ cards: [], waiting: [] })
    open()
    fireEvent.click(await screen.findByRole('button', { name: /^Review / }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText(/Which account is the number/)

    fireEvent.click(within(dialog).getByRole('button', { name: /no plan/i }))
    expect(within(dialog).queryByText(/Which account is the number/)).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add transaction' }))

    expect(await within(dialog).findByText('Choose the account for the number ending 4821 first')).toBeInTheDocument()
    expect(api.submitRecommendation).not.toHaveBeenCalled()
  })

  it('does not ask about a card whose account is known', async () => {
    vi.mocked(api.fetchRecommendations).mockResolvedValue({
      recommendations: [{ ...unknown, accountId: 1, card: { source: 'iberia', digits: '4821' } }],
      next: null,
      openCount: 1,
    })
    open()

    fireEvent.click(await screen.findByRole('button', { name: /^Review / }))

    await screen.findByRole('dialog')
    expect(screen.queryByText(/Which account is the number/)).not.toBeInTheDocument()
  })

  describe('"Same payment?" in the review view', () => {
    const ENTRY = {
      transactionId: 41,
      description: 'Cafe at the till',
      date: '2026-11-09',
      amountCents: 1250,
      type: 'expense',
    }
    const review = async (
      recommendations: api.RecommendationInfo[],
      row: RegExp,
    ) => {
      vi.mocked(api.fetchRecommendations).mockResolvedValue({
        recommendations,
        next: null,
        openCount: recommendations.length,
      })
      open()
      fireEvent.click(await screen.findByRole('button', { name: row }))
      return within(await screen.findByRole('dialog'))
    }
    const block = (dialog: Awaited<ReturnType<typeof review>>) => dialog.findByRole('region', { name: 'Same payment?' })
    const wait = () => act(async () => void (await vi.advanceTimersByTimeAsync(UNDO_MS)))
    beforeEach(() => void vi.mocked(decisionsApi.answerSame).mockResolvedValue(undefined))

    it('shows the entry, and a yes takes the payment off the list and moves on to the next one', async () => {
      const dialog = await review([{ ...known, samePayment: askedAgainst(ENTRY) }, unknown], /^Review Cafe Example/)

      expect(await block(dialog)).toHaveTextContent(
        'Same payment?Keeps your entry Cafe at the tillCafe at the till−12,50 € · Already added, 9 NovYes, sameNo, different',
      )
      expect(dialog.queryByText(/Needs a look|Nothing in doubt/)).not.toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: /^Yes, same/ }))

      expect(await dialog.findByDisplayValue('BRAND NEW PLACE')).toBeInTheDocument()
      await wait()
      expect(vi.mocked(decisionsApi.answerSame).mock.calls.map(([id, same]) => [id, same])).toEqual([[KNOWN, true]])
      expect(api.submitRecommendation).not.toHaveBeenCalled()
    })

    it('a yes that keeps the payment on screen stays on it, under the other’s name, until it is undone', async () => {
      const alert = { ...unknown, amountCents: 1250, merchantRaw: 'Example Bank alert: 12,50 EUR today', named: false }
      const dialog = await review(askedTogether(alert, known), /^Review Unnamed/)
      fireEvent.click(await dialog.findByRole('button', { name: /^Yes, same/ }))

      await waitFor(() => expect(dialog.getByLabelText('Description')).toHaveValue('Cafe Example'))
      expect(dialog.queryByRole('region', { name: 'Same payment?' })).not.toBeInTheDocument()
      expect(dialog.getByRole('heading', { name: 'Review payment' })).toHaveFocus()
      fireEvent.click(screen.getByRole('button', { name: /^Undo/ }))

      expect(await block(dialog)).toBeInTheDocument()
      expect(dialog.getByLabelText('Description')).toHaveValue('')
    })

    it('a save waits for the answer before it, which says whether the payment is there already', async () => {
      let answered = () => {}
      vi.mocked(decisionsApi.answerSame).mockReturnValue(new Promise((resolve) => (answered = () => resolve())))
      const dialog = await review([{ ...known, samePayment: askedAgainst(ENTRY) }], /^Review Cafe Example/)
      fireEvent.click(await dialog.findByRole('button', { name: /^No, different/ }))
      expect(dialog.queryByRole('region', { name: 'Same payment?' })).not.toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: 'Add transaction' }))

      await waitFor(() => expect(decisionsApi.answerSame).toHaveBeenCalledOnce())
      expect(api.submitRecommendation).not.toHaveBeenCalled()
      act(() => answered())
      await waitFor(() => expect(api.submitRecommendation).toHaveBeenCalledWith(KNOWN, expect.anything()))
    })

    it('a save the server refused for an entry asks about it there, in place of an error', async () => {
      vi.mocked(api.submitRecommendation).mockRejectedValueOnce(
        new api.PossibleDuplicateError(ENTRY, { date: '2026-11-10', type: 'expense', amountCents: 990 }),
      )
      const dialog = await review([known], /^Review Cafe Example/)
      fireEvent.change(dialog.getByLabelText(/^Amount/), { target: { value: '9,90' } })
      fireEvent.click(dialog.getByRole('button', { name: 'Add transaction' }))

      expect(await block(dialog)).toHaveFocus()
      expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
      fireEvent.click(dialog.getByRole('button', { name: /^No, different/ }))
      fireEvent.click(dialog.getByRole('button', { name: 'Add transaction' }))

      await waitFor(() => expect(api.submitRecommendation).toHaveBeenCalledTimes(2))
      expect(vi.mocked(decisionsApi.answerSame).mock.calls[0]![2]).toMatchObject({ saved: { amountCents: 990 } })
    })

    it('asks nothing about a payment the server asks nothing about', async () => {
      const dialog = await review([{ ...known, samePayment: null }], /^Review Cafe Example/)

      await dialog.findByText(/^From your bank/)
      expect(dialog.queryByText('Same payment?')).not.toBeInTheDocument()
    })
  })
})
