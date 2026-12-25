import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import { fitName, nameCuts, useTitleName } from './useTitleName'
import type { TitleWords } from './heroTitle'

const long = 'Buy a flat in year 10 and keep investing (a quarter down, 25-year loan)'

describe('where a long name is cut', () => {
  it('cuts at each space past its first 24 letters, not inside brackets, and ends in an ellipsis', () => {
    expect(nameCuts(long)).toEqual([
      'Buy a flat in year 10 and keep investing\u2026',
      'Buy a flat in year 10 and keep\u2026',
      'Buy a flat in year 10 and\u2026',
    ])
  })

  it('cuts inside brackets only where nothing else would do, and a name with no space at a letter, keeping 24', () => {
    expect(nameCuts('Buy a house (with a friend, in year 10)')).toEqual([
      'Buy a house (with a friend, in year\u2026',
      'Buy a house (with a friend, in\u2026',
      'Buy a house (with a friend\u2026',
    ])
    const cuts = nameCuts('Take_a_sabbatical_year_then_invest_twice_as_much')
    expect(cuts[0]).toBe('Take_a_sabbatical_year_then_invest_twice_as_muc\u2026')
    expect(cuts.at(-1)).toBe('Take_a_sabbatical_year_t\u2026')
  })

  it('keeps the whole name where it fits, the longest cut that does, and the shortest where none does', () => {
    expect(fitName(long, () => true)).toBe(long)
    expect(fitName(long, (candidate) => candidate.length <= 42)).toBe('Buy a flat in year 10 and keep investing\u2026')
    expect(fitName(long, () => false)).toBe('Buy a flat in year 10 and\u2026')
    expect(fitName('Short name', (candidate) => candidate.length < 5)).toBe('Short name')
  })
})

function words(
  name: string,
  cut: TitleWords['cut'] = 'always',
): TitleWords {
  return { name, lead: ' reaches ', figure: '3,22M \u20ac', after: ' invested in 30 years', cut }
}

function Title({ title, narrow }: { title: TitleWords; narrow: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const name = useTitleName(heading, title, narrow)
  return (
    <div>
      <h3 ref={heading} style={{ lineHeight: '20px' }}>
        <span data-title-name="">{name}</span>
        {title.lead}
        {title.figure}
        {title.after}
      </h3>
    </div>
  )
}

describe('useTitleName', () => {
  afterEach(() => vi.restoreAllMocks())

  // Thirty letters to a line, as a narrow phone has them.
  const lines = () =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: 20 * Math.ceil((this.textContent ?? '').length / 30) } as DOMRect
    })

  it('cuts a long name on a phone as little as keeps the title to three lines, and leaves no copy behind', () => {
    lines()
    const { container } = render(<Title title={words(long)} narrow />)
    const shown = screen.getByRole('heading').querySelector('[data-title-name]')!.textContent
    expect(shown).toMatch(/\u2026$/)
    expect(`${shown} reaches 3,22M \u20ac invested in 30 years`.length).toBeLessThanOrEqual(90)
    expect(long.startsWith(shown.slice(0, -1))).toBe(true)
    expect(container.querySelectorAll('h3')).toHaveLength(1)
  })

  it('sizes its copy of the heading to the fraction of a pixel, not to the width rounded up', () => {
    // A heading 250.81px wide, which clientWidth gives as 251: a copy 251px wide fitted on three lines a title that took four.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(251)
    const widths: string[] = []
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.style.visibility === 'hidden') widths.push(this.style.width)
      return { width: 250.81, height: 20 * Math.ceil((this.textContent ?? '').length / 30) } as DOMRect
    })
    render(<Title title={words(long)} narrow />)
    expect(widths.length).toBeGreaterThan(0)
    expect(new Set(widths)).toEqual(new Set(['250.81px']))
  })

  it('leaves the name whole on a wide screen, where it is not to be cut, and where it already fits', () => {
    lines()
    const { rerender } = render(<Title title={words(long)} narrow={false} />)
    expect(screen.getByText(long)).toBeInTheDocument()
    rerender(<Title title={words(long, 'wide')} narrow />)
    expect(screen.getByText(long)).toBeInTheDocument()
    rerender(<Title title={words('Path A')} narrow />)
    expect(screen.getByText('Path A')).toBeInTheDocument()
  })
})
