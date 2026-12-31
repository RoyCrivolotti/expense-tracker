// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LeaveButton } from './LeaveButton'

afterEach(() => {
  delete (Element.prototype as Partial<Element>).scrollIntoView
})

it('brings its row of buttons into view when it comes, and only then', () => {
  const shown: Element[] = []
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    shown.push(this)
  })
  const row = (off: boolean) => (
    <div data-testid="row">
      <LeaveButton off={off} onLeave={undefined} />
      <button type="button">Try again</button>
    </div>
  )
  const { rerender } = render(row(false))
  rerender(row(true))
  expect(shown).toEqual([screen.getByTestId('row')])
})
