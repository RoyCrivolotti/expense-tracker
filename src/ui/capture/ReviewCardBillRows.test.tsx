import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecommendationInfo } from '#src/data/recommendationsApi.ts'
import { billRec, type BillWorld } from '#src/testing/cardBillKit.ts'
import { makeTransaction } from '#src/testing/factories.ts'
import { askedTogether, makeReviewModel, pushAt } from '#src/testing/reviewKit.ts'
import { MoneyFormatProvider } from '../hooks/MoneyFormatProvider'
import ReviewCard from './ReviewCard'
import styles from './ReviewList.module.css'
import type { ReviewCore } from './reviewContext'
import { localToday } from './reviewToday'

const model = makeReviewModel()
const id = (n: number) => `0b0c0d0e-1111-4222-8333-44445555666${n}`
const REMEMBERED: BillWorld = { answers: [['PAGO RECIBO EJEMPLO', { answer: 'yes', accountId: 2 }]] }

function makeCore(
  items: RecommendationInfo[],
  over: Partial<ReviewCore> = {},
): ReviewCore {
  return {
    model,
    items,
    loads: 1,
    count: items.length,
    listed: items.length,
    today: localToday(),
    hasMore: false,
    more: vi.fn(),
    error: null,
    retry: vi.fn(),
    failures: new Map(),
    canWrite: true,
    decide: vi.fn(),
    statementMarked: vi.fn(),
    submit: vi.fn().mockResolvedValue(makeTransaction({ id: 9 })),
    openForm: vi.fn(),
    flush: vi.fn(),
    refused: vi.fn(),
    ...over,
  }
}

function Harness({ core }: { core: ReviewCore }) {
  const [sheet, setSheet] = useState(false)
  return <ReviewCard core={core} sheet={sheet} onSheet={setSheet} />
}
const show = (core: ReviewCore) =>
  render(
    <MoneyFormatProvider currencyCode="EUR" numberLocale="de-DE">
      <Harness core={core} />
    </MoneyFormatProvider>,
  )

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 4, 12))
  localStorage.setItem('exp-review-card', 'open')
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('a row that may be a card bill', () => {
  it('asks in amber, and offers Review, never a one-tap Add', () => {
    show(makeCore([billRec({ id: id(1) })]))
    const row = screen.getByRole('listitem')

    expect(within(row).getByText('Card bill payment?')).toHaveClass(styles.need!)
    expect(within(row).getByText('Review')).toHaveClass(styles.review!)
    expect(within(row).queryByText('Add')).not.toBeInTheDocument()
  })

  it('names the card plainly for a remembered sender, and marks it paid in one tap as a held decision', () => {
    const core = makeCore([billRec({ id: id(1) }, REMEMBERED), billRec({ id: id(2), localDate: '2026-11-06' })])
    show(core)
    const row = screen.getAllByRole('listitem')[0]!

    expect(within(row).getByText('Travel Credit bill')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: 'Mark Travel Credit October paid, 1.000,00 €' }))

    const [recId, message, failure, , extras] = vi.mocked(core.decide).mock.calls[0]!
    expect(recId).toBe(id(1))
    expect(message).toContain('Travel Credit October marked paid · 2 Nov')
    expect(failure).toBe('remove PAGO RECIBO EJEMPLO as a card bill')
    expect(extras?.putBack).toBeUndefined()
    expect(extras?.also).toEqual([])
    expect(core.openForm).not.toHaveBeenCalled()
  })

  it('says Review when another payment of the same amount may be the same bill, and lists it ticked there', () => {
    const core = makeCore([
      billRec({ id: id(1) }, REMEMBERED),
      billRec({ id: id(2), localDate: '2026-11-03', merchantRaw: 'RENT SHARE EXAMPLE' }),
    ])
    show(core)
    const row = screen.getAllByRole('listitem')[0]!

    expect(within(row).getByText('Travel Credit bill')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /^Mark/ })).not.toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: /^Review PAGO RECIBO EJEMPLO/ }))

    expect(core.decide).not.toHaveBeenCalled()
    expect(vi.mocked(core.openForm).mock.calls[0]![0].cardBill?.others.map((o) => o.id)).toEqual([id(2)])
  })

  it('says why it needs a look in the review view, and opens the block there', () => {
    const core = makeCore([billRec({ id: id(1) })])
    show(core)

    fireEvent.click(screen.getByRole('button', { name: /^Review PAGO RECIBO EJEMPLO/ }))

    const seed = vi.mocked(core.openForm).mock.calls[0]![0]
    expect(seed.intro?.reasons[0]).toBe('it may be a card bill')
    expect(seed.cardBill?.asked).toBe(true)
  })
})

describe('a pair that may be a card bill', () => {
  const both = { amountCents: 100000, localDate: '2026-11-04' }
  const notice = (world: BillWorld = {}) =>
    billRec(
      { id: id(1), ...both, merchantRaw: 'Heads up: 1000,00 EUR is due', occurredAt: pushAt(2026, 11, 2, 10, 2) },
      { minus: false, ...world },
    )
  const charge = (world: BillWorld = {}) =>
    billRec({ id: id(2), ...both, occurredAt: pushAt(2026, 11, 4, 8, 10) }, world)

  it('asks "Card bill?" in place of "Same payment?", with Review on both rows and no button', () => {
    show(makeCore(askedTogether(charge(), notice())))
    const [top, bottom] = screen.getAllByRole('listitem')

    expect(top).toHaveClass(styles.tieTop!)
    expect(within(top!).getByText('Card bill?')).toBeInTheDocument()
    expect(screen.queryByText('Same payment?')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Yes, same|^No, different|^Mark/ })).not.toBeInTheDocument()
    expect(within(bottom!).getByText('Card bill payment?')).toBeInTheDocument()
  })

  it('offers Mark paid on the tie for a remembered sender, which takes the other half with it', () => {
    const core = makeCore(askedTogether(charge(REMEMBERED), notice()))
    show(core)
    const [top, bottom] = screen.getAllByRole('listitem')
    // Said once, on the tie: both rows open the review view.
    for (const row of [top!, bottom!]) expect(within(row).getByText('Review')).toHaveClass(styles.review!)

    fireEvent.click(within(top!).getByRole('button', { name: 'Mark Travel Credit October paid, 1.000,00 €' }))

    const [recId, , , , extras] = vi.mocked(core.decide).mock.calls[0]!
    expect([recId, extras?.also]).toEqual([id(2), [id(1)]])
  })

  it('says only "Card bill?" where the app cannot write', () => {
    show(makeCore(askedTogether(charge(REMEMBERED), notice()), { canWrite: false, submit: undefined }))

    expect(screen.getByText('Card bill?').parentElement).toHaveTextContent(/^Card bill\?$/)
    expect(within(screen.getByRole('list')).queryByRole('button')).not.toBeInTheDocument()
  })
})
