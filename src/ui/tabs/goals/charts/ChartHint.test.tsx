import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ChartHint, ChartHowToRead } from './ChartHint'

afterEach(cleanup)

describe('the hero chart\u2019s help', () => {
  const hint = { lead: 'In 2026 euros.', rest: 'At a purchase year, return applies.' }

  it('says what the euros are above the hero chart, and nothing else there', () => {
    render(<ChartHint hint={hint} isHero />)
    expect(screen.getByText(hint.lead).tagName).toBe('P')
    expect(screen.queryByText(hint.rest)).toBeNull()
  })

  it('keeps the rest under it behind "How to read this chart", word for word, one tap away', () => {
    const { container } = render(<ChartHowToRead hint={hint} isHero />)
    const details = container.querySelector('details')!
    expect(details.open).toBe(false)
    expect(screen.getByText(hint.rest).closest('details')).toBe(details)
    fireEvent.click(screen.getByText('How to read this chart'))
    expect(details.open).toBe(true)
  })

  it('leaves the smaller charts\u2019 line whole and open, and says nothing without a hint', () => {
    const { container, rerender } = render(
      <>
        <ChartHint hint={hint} isHero={false} />
        <ChartHowToRead hint={hint} isHero={false} />
      </>,
    )
    expect(container.querySelector('details')).toBeNull()
    expect(screen.getByText('In 2026 euros. At a purchase year, return applies.').tagName).toBe('P')
    rerender(
      <>
        <ChartHint hint={null} isHero />
        <ChartHowToRead hint={null} isHero />
      </>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
