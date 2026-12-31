import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildExpenseModel } from '#src/ui/buildExpenseModel.ts'
import { makeDataset, makeTransaction } from '#src/testing/factories.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { CashPanel } from './CashPanel'

describe('CashPanel', () => {
  beforeEach(() => {
    installFakeMatchMedia()
  })

  it('holds the whole yearly overview, its title and its note in one card', () => {
    const model = buildExpenseModel(
      makeDataset({
        transactions: [
          makeTransaction({ id: 1, date: '2026-02-05', budgetMonth: '2026-02' }),
          makeTransaction({ id: 2, date: '2026-03-05', budgetMonth: '2026-03' }),
        ],
      }),
    )
    render(<CashPanel model={model} month="2026-03" openMonth="2026-03" />)

    const card = screen.getByRole('heading', { level: 2, name: 'Yearly overview' }).closest('section')!
    expect(card).toHaveTextContent('What came in and went out each month.')
    expect(card).toHaveTextContent('February 2026')
    expect(card).toHaveTextContent('March 2026')
    expect(card.querySelector('section')).toBeNull()
  })
})
