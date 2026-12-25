import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeedBillCard, SeedCardBill } from '../actions'
import { setMotionDisabledForTests } from '../hooks/motion'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import { ToastContext } from '../hooks/useToast'
import CardBillBlock from './CardBillBlock'

const showToast = vi.fn()
const TRAVEL: SeedBillCard = {
  accountId: 2,
  name: 'Travel Credit',
  statement: { kind: 'to-pay', yearMonth: '2026-11', totalCents: 98250 },
}
const GARDEN: SeedBillCard = { accountId: 4, name: 'Garden Rewards', statement: { kind: 'nothing' } }
const NEXT = { recommendationId: 'next' }

function bill(over: Partial<SeedCardBill> = {}): SeedCardBill {
  return {
    asked: true,
    cards: [TRAVEL],
    amountCents: 100000,
    paidOn: '2026-12-02',
    others: [
      { id: 'a', label: 'Also remove the other 1.000,00 € waiting (1 Dec)' },
      { id: 'b', label: 'Also remove the other 1.000,00 € waiting (3 Dec)' },
    ],
    merchant: 'TRAVEL CARDS',
    mark: vi.fn(() => NEXT),
    notCardBill: vi.fn(() => Promise.resolve()),
    ...over,
  }
}

function show(b: SeedCardBill) {
  const onLeave = vi.fn()
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <ToastContext.Provider value={{ showToast }}>
        <CardBillBlock bill={b} onLeave={onLeave} />
      </ToastContext.Provider>
    </MoneyFormatProvider>,
  )
  return onLeave
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })

beforeEach(() => setMotionDisabledForTests(true))
afterEach(() => {
  vi.clearAllMocks()
  setMotionDisabledForTests(false)
})

describe('the card-bill block', () => {
  it('asks about the one card, says what is logged and how the charge compares, and when it is marked paid', () => {
    show(bill())

    const block = screen.getByRole('region', { name: 'Card bill' })
    expect(block).toHaveTextContent('Is this your Travel Credit bill?')
    expect(block).toHaveTextContent('November statement: 982,50 € logged')
    expect(block).toHaveTextContent('The bank charged 17,50 € more. Some purchases may not be logged.')
    expect(block).toHaveTextContent('Paid on Wed 2 Dec')
    expect(screen.getAllByRole('checkbox').map((c) => (c as HTMLInputElement).checked)).toEqual([true, true])
    expect(button('Mark November paid')).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'This is a card bill' })).not.toBeInTheDocument()
  })

  it('sends only the rows left ticked, hands over to the next payment, and takes no second press', () => {
    const b = bill()
    const onLeave = show(b)

    fireEvent.click(screen.getByRole('checkbox', { name: /waiting \(1 Dec\)/ }))
    fireEvent.click(button('Mark November paid'))
    fireEvent.click(button('Mark November paid'))

    expect(b.mark).toHaveBeenCalledExactlyOnceWith(TRAVEL, '2026-12-02', ['b'])
    expect(onLeave).toHaveBeenCalledExactlyOnceWith(NEXT)
    expect(button('Mark November paid')).toBeDisabled()
  })

  it('moves the paid day with the edge note', () => {
    const notice = {
      text: 'Budget month edge.',
      original: { date: '2026-11-30', label: 'Mon 30 Nov' },
      alternate: { date: '2026-12-01', label: 'Tue 1 Dec' },
    }
    const b = bill({ paidOn: '2026-11-30', notice })
    show(b)

    fireEvent.click(button('Use Tue 1 Dec'))
    fireEvent.click(button('Mark November paid'))

    expect(b.mark).toHaveBeenCalledWith(TRAVEL, '2026-12-01', ['a', 'b'])
  })

  it('offers each card that fits, none picked, and asks nothing more until one is', () => {
    const b = bill({ cards: [TRAVEL, GARDEN] })
    show(b)

    expect(screen.getByText('Which card is this bill for?')).toBeInTheDocument()
    expect(button('Travel Credit, November')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: /^Mark/ })).not.toBeInTheDocument()

    fireEvent.click(button('Garden Rewards'))

    expect(button('Garden Rewards')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Nothing logged on Garden Rewards to pay.')).toBeInTheDocument()
    expect(screen.queryByText(/Paid on/)).not.toBeInTheDocument()
    fireEvent.click(button('Remove as card bill'))
    expect(b.mark).toHaveBeenCalledWith(GARDEN, '2026-12-02', ['a', 'b'])
  })

  it('says when the statement was already marked paid, and only removes the rows', () => {
    const paid: SeedBillCard = {
      ...TRAVEL,
      statement: { kind: 'paid', yearMonth: '2026-11', totalCents: 100000, paidOn: '2026-12-01' },
    }
    show(bill({ cards: [paid] }))

    expect(screen.getByText('Already marked paid on 1 Dec.')).toBeInTheDocument()
    expect(button('Remove, already paid')).toBeInTheDocument()
  })

  it('says settled, not paid, for a statement that came to a credit and was settled', () => {
    const settled: SeedBillCard = {
      ...TRAVEL,
      statement: { kind: 'paid', yearMonth: '2026-11', totalCents: -29_050, paidOn: '2026-12-01' },
    }
    show(bill({ cards: [settled] }))

    expect(screen.getByText('Already marked settled on 1 Dec.')).toBeInTheDocument()
    expect(button('Remove, already settled')).toBeInTheDocument()
    expect(screen.queryByText(/paid/)).not.toBeInTheDocument()
  })

  it('says when the charge matches, or is less than what is logged', () => {
    const at = (totalCents: number) => ({ ...TRAVEL, statement: { ...TRAVEL.statement, totalCents } as const })
    const { unmount } = render(
      <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
        <CardBillBlock bill={bill({ cards: [at(100000)] })} onLeave={vi.fn()} />
      </MoneyFormatProvider>,
    )
    expect(screen.getByText('Matches what you logged.')).toBeInTheDocument()
    unmount()
    show(bill({ cards: [at(101818)] }))
    expect(
      screen.getByText('The bank charged 18,18 € less. A refund may be missing, or a purchase logged twice.'),
    ).toBeInTheDocument()
  })

  it('waits behind "This is a card bill" when nothing pointed at a card, then offers every card', () => {
    show(bill({ asked: false, cards: [TRAVEL, GARDEN] }))

    expect(screen.queryByRole('region', { name: 'Card bill' })).not.toBeInTheDocument()
    fireEvent.click(button('This is a card bill'))

    expect(screen.getByText('Which card is this bill for?')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'This is a card bill' })).not.toBeInTheDocument()
  })

  it('leaves once "Not a card bill" is taken, and says what it remembers for a named merchant', async () => {
    const b = bill()
    show(b)

    await act(() => Promise.resolve(fireEvent.click(button('Not a card bill'))))

    expect(b.notCardBill).toHaveBeenCalledOnce()
    expect(screen.queryByRole('region', { name: 'Card bill' })).not.toBeInTheDocument()
    expect(showToast).toHaveBeenCalledWith("Won't ask about TRAVEL CARDS again", 'success')
    expect(b.mark).not.toHaveBeenCalled()
  })

  it('says nothing to remember for a payment with no merchant', async () => {
    show(bill({ merchant: null }))
    await act(() => Promise.resolve(fireEvent.click(button('Not a card bill'))))
    expect(showToast).not.toHaveBeenCalled()
  })

  it('stays with the reason when "Not a card bill" fails, and can be tried again', async () => {
    const b = bill({ notCardBill: vi.fn(() => Promise.reject(new Error('Request failed (500)'))) })
    show(b)

    await act(() => Promise.resolve(fireEvent.click(button('Not a card bill'))))

    expect(screen.getByRole('alert')).toHaveTextContent('Request failed (500)')
    expect(button('Not a card bill')).toBeEnabled()
    expect(screen.getByRole('region', { name: 'Card bill' })).toBeInTheDocument()
  })
})
