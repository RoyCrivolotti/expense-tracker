import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeScenario } from '#src/testing/factories.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { NARROW_MQ } from '../useGoalsNarrow'
import { NetWorthChart } from './NetWorthChart'

const long = 'Buy a flat in year 10 and keep investing (a quarter down, 25-year loan)'

function renderTitle(name: string) {
  const plan = makeScenario({ id: 4, name })
  render(<NetWorthChart milestones={[]} scenarios={[plan]} draft={plan} activeId={4} variant="hero" />)
  return screen.getByRole('heading', { level: 3 })
}

describe('what a screen reader hears of the hero title', () => {
  beforeEach(() => {
    installFakeMatchMedia((q) => q === NARROW_MQ)
    // Thirty letters to a line, as a narrow phone has them, and 20px lines.
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      () => ({ lineHeight: '20px', getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration,
    )
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: 20 * Math.ceil((this.textContent ?? '').length / 30) } as DOMRect
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    installFakeMatchMedia()
  })

  it('is the whole sentence, name uncut, where the phone cuts the name', () => {
    const title = renderTitle(long)
    const shown = title.querySelector('[data-title-name]')!.textContent
    expect(shown).toMatch(/\u2026$/)
    expect(title).toHaveAttribute(
      'aria-label',
      expect.stringMatching(new RegExp(`^${long.replace(/[()]/g, '\\$&')} reaches `)),
    )
    expect(title.getAttribute('aria-label')).toBe(`${long}${title.textContent.slice(shown.length)}`)
  })

  it('is the heading\u2019s own text, with no label, where nothing is cut', () => {
    const title = renderTitle('Path A')
    expect(title).not.toHaveAttribute('aria-label')
    expect(title).toHaveAccessibleName(title.textContent)
    // A right-to-left name sets its own direction, so a wide screen's cut takes its end, not its start.
    expect(title.querySelector('[data-title-name]')).toHaveAttribute('dir', 'auto')
  })
})
