import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOUBLE_TAP_MS, endDoubleTap } from './doubleTap'

const HERE = { detail: 1, clientX: 100, clientY: 600 }
const ELSEWHERE = { detail: 1, clientX: 340, clientY: 160 }

describe('endDoubleTap', () => {
  const pressed = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    pressed.mockClear()
    document.body.addEventListener('click', pressed)
  })
  afterEach(() => {
    document.body.removeEventListener('click', pressed)
    vi.runAllTimers()
    vi.useRealTimers()
  })
  const tap = (at: typeof HERE) => fireEvent.click(document.body, at)

  it('drops every tap at the same place until the time is up', () => {
    endDoubleTap(HERE)
    tap(HERE)
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 1)
    tap({ ...HERE, clientX: 120 })
    expect(pressed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    tap(HERE)
    expect(pressed).toHaveBeenCalledOnce()
  })

  it('is over once a tap lands somewhere else, so going back to the same place works', () => {
    endDoubleTap(HERE)
    tap(ELSEWHERE)
    tap(HERE)
    expect(pressed).toHaveBeenCalledTimes(2)
  })

  it('leaves a key press alone, as the first press and in between', () => {
    endDoubleTap({ ...HERE, detail: 0 })
    tap(HERE)
    expect(pressed).toHaveBeenCalledOnce()
    endDoubleTap(HERE)
    tap({ detail: 0, clientX: 0, clientY: 0 })
    tap(HERE)
    expect(pressed).toHaveBeenCalledTimes(2)
  })

  it('leaves a click that says no place alone, such as one made by a program', () => {
    const nowhere = { detail: 1, clientX: 0, clientY: 0 }
    endDoubleTap(nowhere)
    tap(nowhere)
    expect(pressed).toHaveBeenCalledOnce()
  })
})
