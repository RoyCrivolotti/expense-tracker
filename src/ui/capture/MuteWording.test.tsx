import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionSeed } from '../actions'
import { setMotionDisabledForTests } from '../hooks/motion'
import { DOUBLE_TAP_MS } from './doubleTap'
import MuteWording from './MuteWording'

const NEXT: TransactionSeed = { recommendationId: 'next' }
const setUp = (added: number) => {
  const mute = vi.fn((_confirmed: boolean) => NEXT)
  const onLeave = vi.fn()
  render(<MuteWording mute={{ words: 'card used … at …', added: () => added, mute }} onLeave={onLeave} />)
  return { mute, onLeave }
}
const never = () => screen.getByRole('button', { name: 'Never recommend these' })
const confirm = () => screen.queryByRole('button', { name: 'Never recommend them' })

beforeEach(() => setMotionDisabledForTests(true))
afterEach(() => setMotionDisabledForTests(true))

describe('"Never recommend…"', () => {
  it('quotes the words it mutes above the button, which is described by them', () => {
    setUp(0)
    expect(screen.getByText('Notifications worded “card used … at …”')).toBeVisible()
    expect(never()).toHaveAccessibleDescription('Notifications worded “card used … at …”')
  })

  it('mutes a wording never added in one tap, and moves on', () => {
    const { mute, onLeave } = setUp(0)
    fireEvent.click(never())
    expect(mute.mock.calls).toEqual([[false]])
    expect(onLeave).toHaveBeenCalledWith(NEXT)
  })

  it.each([
    [1, 'You have added 1 payment from notifications worded like this. New ones will not show up.'],
    [13, 'You have added 13 payments from notifications worded like this. New ones will not show up.'],
  ])('asks a second time for one added %i times, naming the count', (added, text) => {
    const { mute, onLeave } = setUp(added)
    fireEvent.click(never())
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    fireEvent.click(never())
    expect(mute).not.toHaveBeenCalled()

    fireEvent.click(confirm()!)
    expect(mute.mock.calls).toEqual([[true]])
    expect(onLeave).toHaveBeenCalledWith(NEXT)
  })

  it('"Keep them" mutes nothing and gives the focus back', () => {
    const { mute } = setUp(13)
    fireEvent.click(never())
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }))
    expect(confirm()).not.toBeInTheDocument()
    expect(never()).toHaveFocus()
    expect(mute).not.toHaveBeenCalled()
  })

  it('leaves inert over its exit, so a late tap answers nothing', () => {
    setMotionDisabledForTests(false)
    setUp(13)
    fireEvent.click(never())
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }))
    expect(screen.getByText('Never recommend them').closest('[inert]')).not.toBeNull()
  })

  it('drops the second half of a double tap, wherever it lands, and no tap after that or elsewhere', () => {
    vi.useFakeTimers()
    const at = { detail: 1, clientX: 100, clientY: 600 }
    const { mute } = setUp(13)
    fireEvent.click(never(), at)
    fireEvent.click(confirm()!, { ...at, detail: 2 })
    expect(mute).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }), { ...at, clientY: 660 })
    expect(confirm()).not.toBeInTheDocument()
    fireEvent.click(never())
    vi.advanceTimersByTime(DOUBLE_TAP_MS)
    fireEvent.click(confirm()!, at)
    expect(mute).toHaveBeenCalledOnce()
    vi.runAllTimers()
    vi.useRealTimers()
  })

  it('sends once for a double tap on the answer', () => {
    vi.useFakeTimers()
    const at = { detail: 1, clientX: 100, clientY: 650 }
    const { mute } = setUp(13)
    fireEvent.click(never())
    fireEvent.click(confirm()!, at)
    fireEvent.click(confirm()!, { ...at, detail: 2 })
    expect(mute).toHaveBeenCalledOnce()
    vi.runAllTimers()
    vi.useRealTimers()
  })
})
