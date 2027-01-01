import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TabbedChart } from './SecondaryTabs'

const REM = 16

/** About what a letter of the picker takes, in pixels. */
const LETTER = 7.5

/** jsdom lays nothing out: the strip is `room` wide, and each name as wide as its letters. */
function layOut(room: number) {
  document.documentElement.style.fontSize = `${REM}px`
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(room)
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    return new DOMRect(0, 0, (this.startContainer.textContent ?? '').length * LETTER, REM)
  })
}

/** The name the fade at the strip's end lies over. */
function cutName(room: number): string | null | undefined {
  layOut(room)
  const { unmount } = render(
    <TabbedChart view="compare" onViewChange={() => {}}>
      chart
    </TabbedChart>,
  )
  const padding = Number.parseFloat(screen.getByRole('radiogroup').style.getPropertyValue('--strip-padding')) * REM
  let right = 0
  const cut = screen.getAllByRole('radio').find((option) => {
    right += (option.textContent ?? '').length * LETTER + 2 * padding
    return right > room - REM
  })
  unmount()
  return cut?.textContent
}

describe('the chart picker', () => {
  afterEach(() => {
    document.documentElement.style.fontSize = ''
    vi.restoreAllMocks()
  })

  it('never ends on FI, at any width of a phone', () => {
    const names = new Set<string | null | undefined>()
    for (let room = 260; room <= 440; room += 2) names.add(cutName(room))
    expect(names).toContain('Milestones')
    expect(names).not.toContain('FI')
  })
})
