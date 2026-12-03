import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXIT_MS, setMotionDisabledForTests } from '../hooks/motion'
import { FadingText, Folds } from './Folds'
import styles from './Folds.module.css'
import { Presence } from './Presence'

const list = (
  keys: string,
  say = '',
) => <Folds as="li" items={[...keys].map((key) => ({ key, className: `of-${key}`, node: key + say }))} />

const row = (text: string) => screen.getByText(text).parentElement!
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers()
  setMotionDisabledForTests(false)
})

afterEach(() => {
  vi.useRealTimers()
  setMotionDisabledForTests(true)
})

describe('Folds', () => {
  it('holds a leaving item where it was and as it was, inert, until its fold is over', () => {
    const { rerender } = render(list('abc'))
    rerender(list('ac', ' now'))

    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['a now', 'b', 'c now'])
    expect(row('b')).toHaveAttribute('inert')
    expect(row('b')).toHaveClass(styles.leaving!, 'of-b')
    expect(row('b').style.getPropertyValue('--exit-ms')).toBe(`${EXIT_MS.fold}ms`)
    expect(row('c now')).not.toHaveAttribute('inert')

    pass(EXIT_MS.fold)
    expect(screen.queryByText('b')).not.toBeInTheDocument()
  })

  it('unfolds an item that comes back, and not one that was there from the start', () => {
    const { rerender } = render(list('ab'))
    expect(row('a')).not.toHaveClass(styles.arriving!)
    rerender(list('b'))
    pass(EXIT_MS.fold)
    rerender(list('ab'))

    expect(row('a')).toHaveClass(styles.arriving!)
    expect(row('a')).not.toHaveAttribute('inert')
    expect(row('b')).not.toHaveClass(styles.arriving!)
  })

  it('removes an item at once when motion is off', () => {
    setMotionDisabledForTests(true)
    const { rerender } = render(list('ab'))
    rerender(list('a'))

    expect(screen.queryByText('b')).not.toBeInTheDocument()
  })

  it('folds nothing in a sheet that is closing: the sheet slides away whole', () => {
    const sheet = (show: boolean) => (
      <Presence show={show} exitMs={EXIT_MS.sheet}>
        {list('a')}
      </Presence>
    )
    const { rerender } = render(sheet(true))
    rerender(sheet(false))

    expect(row('a')).not.toHaveClass(styles.leaving!)
  })
})

describe('FadingText', () => {
  it('fades the old wording out under the new, which is the only one read out', () => {
    const { rerender } = render(<FadingText text="Unnamed" />)
    rerender(<FadingText text="Example Utility" />)

    expect(screen.getByText('Unnamed')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('Unnamed')).toHaveClass(styles.fadeOut!)
    expect(screen.getByText('Example Utility')).toHaveClass(styles.fadeIn!)
    expect(screen.getByText('Example Utility')).not.toHaveAttribute('aria-hidden')

    pass(EXIT_MS.fold)
    expect(screen.queryByText('Unnamed')).not.toBeInTheDocument()
  })
})
