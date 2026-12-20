import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Scrolling } from './deleteParts'

/** jsdom lays nothing out, so the sizes a browser would give are set by hand. */
function sized(
  box: HTMLElement,
  sizes: { scrollTop: number; clientHeight: number; scrollHeight: number },
) {
  for (const [name, value] of Object.entries(sizes)) Object.defineProperty(box, name, { value, configurable: true })
}

describe('what scrolls in the sheet', () => {
  it('says at each edge whether something is out of sight there, as it scrolls', () => {
    const { unmount } = render(
      <Scrolling>
        <p>The points</p>
      </Scrolling>,
    )
    const box = screen.getByText('The points').parentElement?.parentElement as HTMLElement
    expect(box).not.toHaveAttribute('data-above')
    expect(box).not.toHaveAttribute('data-below')

    sized(box, { scrollTop: 0, clientHeight: 100, scrollHeight: 300 })
    act(() => void fireEvent.scroll(box))
    expect(box).not.toHaveAttribute('data-above')
    expect(box).toHaveAttribute('data-below')

    sized(box, { scrollTop: 100, clientHeight: 100, scrollHeight: 300 })
    act(() => void fireEvent.scroll(box))
    expect(box).toHaveAttribute('data-above')
    expect(box).toHaveAttribute('data-below')

    sized(box, { scrollTop: 200, clientHeight: 100, scrollHeight: 300 })
    act(() => void fireEvent.scroll(box))
    expect(box).toHaveAttribute('data-above')
    expect(box).not.toHaveAttribute('data-below')
    unmount()
  })
})
