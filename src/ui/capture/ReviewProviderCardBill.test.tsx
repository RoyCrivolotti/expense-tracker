import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as decisions from '#src/data/recommendationDecisionsApi.ts'
import * as api from '#src/data/recommendationsApi.ts'
import { billRec, statement, type BillWorld } from '#src/testing/cardBillKit.ts'
import { makeActions } from '#src/testing/makeActions.ts'
import { makeReviewModel, pushAt } from '#src/testing/reviewKit.ts'
import type { ExpenseActions } from '../actions'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastContext } from '../hooks/useToast'
import { ReviewProvider } from './ReviewProvider'
import { useReviewCore } from './reviewContext'
import { useReviewApi } from './useReviewApi'
import { UNDO_MS } from './usePendingAction'

vi.mock('#src/data/recommendationsApi.ts', async (original) => ({
  ...(await original<typeof api>()),
  fetchRecommendations: vi.fn(),
}))
vi.mock('#src/data/recommendationDecisionsApi.ts', () => ({
  dismissRecommendation: vi.fn(),
  dismissDuplicateRecommendation: vi.fn(),
  linkRecommendation: vi.fn(),
  markCardBill: vi.fn(),
  markNotCardBill: vi.fn(),
}))

const id = (n: number) => `0b0c0d0e-1111-4222-8333-44445555666${n}`
const model = makeReviewModel()
const showToast = vi.fn()
const dismissToast = vi.fn()

function Rows() {
  const core = useReviewCore()!
  const r = useReviewApi(core)
  return (
    <div>
      {r.views.map((v) => (
        <div key={v.rec.id} data-testid={v.rec.id}>
          <span data-testid={`bill-${v.rec.id.slice(-1)}`}>{v.cardBill.kind}</span>
          <span>{r.failures.get(v.rec.id)}</span>
          <button onClick={() => r.markPaid(v)} aria-label={r.markLabel(v)}>
            mark {v.rec.id.slice(-1)}
          </button>
          <button onClick={() => r.review(v)}>review {v.rec.id.slice(-1)}</button>
        </div>
      ))}
    </div>
  )
}

/** Travel Credit's bills from this sender were said to be its bills before. */
const REMEMBERED: BillWorld = { answers: [['PAGO RECIBO EJEMPLO', { answer: 'yes', accountId: 2 }]] }
const on = (d: number) => ({ localDate: `2026-11-0${d}`, occurredAt: pushAt(2026, 11, d) })

async function show(recs: api.RecommendationInfo[]) {
  const actions: ExpenseActions = makeActions()
  vi.mocked(api.fetchRecommendations).mockResolvedValue({ recommendations: recs, next: null, openCount: recs.length })
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <ToastContext.Provider value={{ showToast, dismissToast }}>
        <ReviewProvider model={model} actions={actions}>
          <Rows />
        </ReviewProvider>
      </ToastContext.Provider>
    </MoneyFormatProvider>,
  )
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
  return actions
}
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = (name: string | RegExp) => act(() => void fireEvent.click(screen.getByRole('button', { name })))
const shown = (n: number) => screen.queryByTestId(id(n)) !== null

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(decisions.markCardBill).mockResolvedValue(undefined)
  vi.mocked(decisions.markNotCardBill).mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
  showToast.mockReset()
  dismissToast.mockReset()
})

describe('Mark paid in one tap', () => {
  /**
   * The charge of a bill from a remembered sender and the notice that announced it, tied as the same bill, an income of
   * the same amount, and the next bill four days after the charge.
   */
  const list = () => [
    billRec({ id: id(1), localDate: '2026-11-04', occurredAt: pushAt(2026, 11, 4, 8, 10) }, REMEMBERED),
    billRec(
      {
        id: id(2),
        localDate: '2026-11-04',
        occurredAt: pushAt(2026, 11, 2, 10, 2),
        merchantRaw: 'Heads up: 1000,00 EUR is due',
      },
      { minus: false },
    ),
    billRec({ id: id(3), ...on(3), suggestedType: 'income' }),
    billRec({ id: id(4), ...on(8) }),
  ]

  it('holds the statement paid for the undo window, then sends it with the other half of the pair', async () => {
    const actions = await show(list())
    expect(screen.getByTestId('bill-1')).toHaveTextContent('ready')

    press('Mark Travel Credit October paid, 1.000,00 €')

    expect([shown(1), shown(2), shown(3), shown(4)]).toEqual([false, false, true, true])
    expect(showToast.mock.calls[0]![0]).toBe(
      'Travel Credit October marked paid · 4 Nov\nNot added as an expense. To undo later, mark the statement as due.',
    )
    expect(decisions.markCardBill).not.toHaveBeenCalled()
    expect(actions.statementMarked).not.toHaveBeenCalled()
    await tick(UNDO_MS)
    expect(decisions.markCardBill).toHaveBeenCalledExactlyOnceWith(id(1), {
      accountId: 2,
      statement: { yearMonth: '2026-10', paidOn: '2026-11-04' },
      with: [id(2)],
    })
    // Sent, both stay off the list, and the dashboard's statement reads paid on the day marked.
    expect([shown(1), shown(2), shown(3), shown(4)]).toEqual([false, false, true, true])
    expect(actions.statementMarked).toHaveBeenCalledExactlyOnceWith({
      accountId: 2,
      yearMonth: '2026-10',
      paid: true,
      paidOn: '2026-11-04',
    })
  })

  it('takes no payment the person was not shown: another of the same amount sends the bill to the review view', async () => {
    await show([
      billRec({ id: id(1), ...on(2) }, REMEMBERED),
      billRec({ id: id(2), ...on(3), merchantRaw: 'RENT SHARE EXAMPLE' }),
    ])
    expect(screen.getByTestId('bill-1')).toHaveTextContent('ready')

    press('Mark PAGO RECIBO EJEMPLO paid')
    await tick(UNDO_MS)

    expect(showToast).not.toHaveBeenCalled()
    expect(decisions.markCardBill).not.toHaveBeenCalled()
    expect([shown(1), shown(2)]).toEqual([true, true])
  })

  it('sends nothing on Undo, and brings every row back', async () => {
    const actions = await show(list())
    press(/^Mark Travel Credit/)

    const undo = showToast.mock.calls[0]![2] as { onAction: () => void }
    act(() => undo.onAction())
    await tick(UNDO_MS)

    expect(decisions.markCardBill).not.toHaveBeenCalled()
    expect(actions.statementMarked).not.toHaveBeenCalled()
    expect([shown(1), shown(2), shown(3), shown(4)]).toEqual([true, true, true, true])
  })

  it('does nothing on a second press while the first is held', async () => {
    await show(list())
    const button = screen.getByRole('button', { name: /^Mark Travel Credit/ })

    act(() => {
      fireEvent.click(button)
      fireEvent.click(button)
    })
    await tick(UNDO_MS)

    expect(showToast).toHaveBeenCalledOnce()
    expect(decisions.markCardBill).toHaveBeenCalledOnce()
  })

  it('puts every row back with the reason when the server refuses', async () => {
    vi.mocked(decisions.markCardBill).mockRejectedValue(new Error('This recommendation was already decided'))
    const actions = await show(list())

    press(/^Mark Travel Credit/)
    await tick(UNDO_MS)

    expect(actions.statementMarked).not.toHaveBeenCalled()
    expect([shown(1), shown(2)]).toEqual([true, true])
    expect(screen.getByText('This recommendation was already decided')).toBeInTheDocument()
    expect(showToast).toHaveBeenLastCalledWith(
      "Couldn't remove PAGO RECIBO EJEMPLO as a card bill. It is back in the list.",
      'error',
    )
  })

  it('does nothing for a payment only asked about', async () => {
    await show([billRec({ id: id(1) })])
    expect(screen.getByTestId('bill-1')).toHaveTextContent('ask')

    press('Mark PAGO RECIBO EJEMPLO paid')
    await tick(UNDO_MS)

    expect(showToast).not.toHaveBeenCalled()
    expect(decisions.markCardBill).not.toHaveBeenCalled()
  })
})

describe('the review view', () => {
  it('marks only the rows left ticked, and moves on past the ones it took', async () => {
    const actions = await show([
      billRec({ id: id(1), ...on(5) }),
      billRec({ id: id(2), ...on(4) }),
      billRec({ id: id(3), ...on(3) }),
      billRec({ id: id(4), ...on(2), amountCents: 4500 }, { statements: [] }),
    ])
    press('review 1')
    const bill = vi.mocked(actions.onAdd).mock.calls[0]![0]!.cardBill!
    expect(bill.asked).toBe(true)
    expect(bill.others.map((o) => o.id)).toEqual([id(2), id(3)])

    const next: ReturnType<typeof bill.mark>[] = []
    act(() => void next.push(bill.mark(bill.cards[0]!, '2026-11-05', [id(3)])))

    expect(next[0]?.recommendationId).toBe(id(2))
    expect([shown(1), shown(2), shown(3), shown(4)]).toEqual([false, true, false, true])
    await tick(UNDO_MS)
    expect(decisions.markCardBill).toHaveBeenCalledExactlyOnceWith(id(1), {
      accountId: 2,
      statement: { yearMonth: '2026-10', paidOn: '2026-11-05' },
      with: [id(3)],
    })
  })

  it('stops asking once the person says it is not a card bill, and leaves it waiting', async () => {
    const actions = await show([billRec({ id: id(1) })])
    press('review 1')
    const bill = vi.mocked(actions.onAdd).mock.calls[0]![0]!.cardBill!

    await act(() => bill.notCardBill())

    expect(decisions.markNotCardBill).toHaveBeenCalledExactlyOnceWith(id(1))
    expect(screen.getByTestId('bill-1')).toHaveTextContent('none')
    expect(shown(1)).toBe(true)
  })

  it('offers every card behind "This is a card bill" when nothing pointed at one', async () => {
    const actions = await show([
      billRec({ id: id(1) }, { minus: false, statements: [statement(2, '2026-10', 100000)] }),
    ])
    press('review 1')
    const bill = vi.mocked(actions.onAdd).mock.calls[0]![0]!.cardBill!

    expect(bill.asked).toBe(false)
    expect(bill.cards.map((c) => c.name)).toEqual(['Travel Credit', 'Garden Rewards'])
  })
})
