import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EmptyState } from './primitives'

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
