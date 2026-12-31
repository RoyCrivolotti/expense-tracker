import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Card, EmptyState, Kpi } from './primitives'
import moneyStyles from './Money.module.css'

describe('Card', () => {
  it('opens with its title, a level 2 heading, then its control, then what it holds', () => {
    const { container } = render(
      <Card title="Budgets" control={<button type="button">Sort</button>}>
        <p>Rows</p>
      </Card>,
    )

    const card = container.querySelector('section')!
    expect(card).toContainElement(screen.getByRole('heading', { level: 2, name: 'Budgets' }))
    expect(card).toHaveTextContent(/^BudgetsSortRows$/)
    // Unnamed, so it is no landmark of its own: a title adds a heading and nothing else to what is read out.
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('takes a lower heading level where the page has a heading of its own', () => {
    render(
      <Card title="History" titleLevel={3}>
        Rows
      </Card>,
    )

    expect(screen.getByRole('heading', { level: 3, name: 'History' })).toBeInTheDocument()
  })

  it('draws no heading without a title', () => {
    const { container } = render(<Card>Rows</Card>)

    expect(screen.queryByRole('heading')).toBeNull()
    expect(container.querySelector('section')?.innerHTML).toBe('Rows')
  })
})

describe('EmptyState', () => {
  it('shows the empty nest, a dotted egg with no gap band, where nothing has ever been', () => {
    const { container } = render(<EmptyState firstTime>No goals yet.</EmptyState>)

    const logo = screen.getByTestId('logo')
    expect(logo).toHaveAttribute('aria-hidden', 'true')
    expect(logo.querySelector('g')).toBeNull()
    expect(logo.querySelectorAll('path')).toHaveLength(2)
    expect(logo.querySelector('path')?.getAttribute('class')).toMatch(/emptyEgg/)
    expect(container).not.toHaveTextContent('◇')
  })

  it('keeps the plain diamond for a place that is empty only for now', () => {
    const { container } = render(<EmptyState>No transactions match these filters.</EmptyState>)

    expect(screen.queryByTestId('logo')).toBeNull()
    expect(container).toHaveTextContent('◇')
  })
})

describe('Kpi', () => {
  it('sets its amount as a figure standing alone: natural digits, the cents and symbol small, the whole amount read', () => {
    render(<Kpi label="Expenses" cents={13_100} type="expense" />)
    const value = screen.getByText((_, node) => node?.textContent === '−131,00 €' && node.tagName === 'SPAN')
    expect(value).toHaveClass(moneyStyles.figure!)
    expect(value.querySelector(`.${moneyStyles.minor}`)).toHaveTextContent(',00 €')
  })
})
