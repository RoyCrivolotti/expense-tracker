import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMotionDisabledForTests } from '../hooks/motion'
import styles from './Logo.module.css'
import { LogoButton } from './LogoButton'

const LABEL = 'Replay the logo animation'

/** An animation ending on the egg, by the name the browser reports: its keyframes. */
function eggEnds(
  name: string,
  type = 'animationend',
) {
  const egg = screen.getByTestId('logo').querySelector('g > path')!
  // React listens under one of these two names, depending on what the environment's styles support.
  for (const eventType of [type, type === 'animationend' ? 'webkitAnimationEnd' : type])
    fireEvent(egg, Object.assign(new Event(eventType, { bubbles: true }), { animationName: name }))
}

const swing = () => screen.getByTestId('logo').querySelector('g')!
const replaying = () => /replaySwing/.test(swing().getAttribute('class') ?? '')

describe('LogoButton', () => {
  beforeEach(() => setMotionDisabledForTests(false))
  afterEach(() => setMotionDisabledForTests(true))

  it('is a button with a short name, and the drawing in it stays hidden from a screen reader', () => {
    render(<LogoButton size={26} opening={false} onOpeningEnd={vi.fn()} />)
    const button = screen.getByRole('button', { name: LABEL })
    expect(button).toHaveAttribute('type', 'button')
    expect(screen.getByTestId('logo')).toHaveAttribute('aria-hidden', 'true')
  })

  it('plays the lead-in and the opening on a press, and rests again once the opening is over', () => {
    render(<LogoButton size={26} opening={false} onOpeningEnd={vi.fn()} />)
    expect(replaying()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: LABEL }))
    expect(replaying()).toBe(true)
    expect(screen.getByTestId('logo').querySelector('g > path')!.getAttribute('class')).toMatch(/replayGrow/)

    // The lead-in ends first; the mark is only at rest when the opening after it has.
    eggEnds('tuck')
    expect(replaying()).toBe(true)
    eggEnds(styles.grow!)
    expect(replaying()).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: LABEL }))
    expect(replaying()).toBe(true)
  })

  it('ignores a press while the mark is playing, so the animation runs on and does not start over', () => {
    render(<LogoButton size={26} opening={false} onOpeningEnd={vi.fn()} />)
    const button = screen.getByRole('button', { name: LABEL })
    fireEvent.click(button)
    const playing = swing()

    fireEvent.click(button)
    expect(swing()).toBe(playing)
    expect(replaying()).toBe(true)

    eggEnds(styles.grow!)
    expect(replaying()).toBe(false)
  })

  it('ignores a press during the opening, and the opening still ends as it did', () => {
    const onOpeningEnd = vi.fn()
    const { rerender } = render(<LogoButton size={26} opening onOpeningEnd={onOpeningEnd} />)
    fireEvent.click(screen.getByRole('button', { name: LABEL }))
    expect(replaying()).toBe(false)
    expect(swing().getAttribute('class')).toMatch(/swing/)

    eggEnds(styles.grow!)
    expect(onOpeningEnd).toHaveBeenCalled()
    // The press is not kept for later: the mark rests once the opening is over.
    rerender(<LogoButton size={26} opening={false} onOpeningEnd={onOpeningEnd} />)
    expect(swing().getAttribute('class')).toBeNull()
  })

  it('does nothing visible on a press with motion turned down', () => {
    setMotionDisabledForTests(true)
    render(<LogoButton size={26} opening={false} onOpeningEnd={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: LABEL }))
    expect(swing().getAttribute('class')).toBeNull()
  })

  it('takes a press again after a replay is cancelled, as it is when the mark is hidden mid-way', () => {
    render(<LogoButton size={26} opening={false} onOpeningEnd={vi.fn()} />)
    const button = screen.getByRole('button', { name: LABEL })
    fireEvent.click(button)
    fireEvent(swing(), new Event('animationcancel', { bubbles: true }))
    expect(replaying()).toBe(false)

    fireEvent.click(button)
    expect(replaying()).toBe(true)
  })
})
