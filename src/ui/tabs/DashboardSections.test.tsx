import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DashboardSections } from './DashboardSections'

const HEIGHT = 300

/** Lays the sections out one under the other, each 300px tall, with the page already scrolled by `scrolled`. */
function layOut(scrolled: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const section = this.closest('[data-dash-section]')
    const at = [...document.querySelectorAll('[data-dash-section]')].findIndex((el) => el === section)
    const top = at * HEIGHT - scrolled
    return { top, bottom: top + HEIGHT, height: HEIGHT } as DOMRect
  })
  return vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
}

const draw = (columns: boolean) => (
  <DashboardSections
    columns={columns}
    sections={{
      figures: <p>Figures</p>,
      statements: <p>Statements</p>,
      budgets: <p>Budgets</p>,
      goals: <p>Goals</p>,
      recent: <p>Recent</p>,
    }}
  />
)

describe('the section being read when the Dashboard changes layout', () => {
  afterEach(() => vi.restoreAllMocks())

  it('is scrolled back to where it was on the screen, both ways', () => {
    // Statements, second on a phone and third on a computer, has its top 10px under the top of the screen.
    const scrollBy = layOut(HEIGHT - 10)
    const { rerender } = render(draw(false))

    rerender(draw(true))
    expect(scrollBy.mock.calls).toEqual([[0, HEIGHT]])

    // Budgets is at that place now, and goes third on the way back.
    rerender(draw(false))
    expect(scrollBy.mock.calls).toEqual([
      [0, HEIGHT],
      [0, HEIGHT],
    ])
  })

  it('is left alone by an update that keeps the layout', () => {
    const scrollBy = layOut(HEIGHT - 10)
    const { rerender } = render(draw(false))

    rerender(draw(false))
    expect(scrollBy).not.toHaveBeenCalled()
  })
})
