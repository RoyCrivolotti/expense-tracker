import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endedWhy, forgetEndedWhy, noteEndedWhy, onEndedWhyChange } from './endedWhy'

beforeEach(() => void vi.stubGlobal('window', new EventTarget()))
afterEach(() => {
  vi.unstubAllGlobals()
  forgetEndedWhy()
})

describe('why the session was ended', () => {
  it('is told to the tab that heard it, which gets no storage event of its own', () => {
    const listener = vi.fn()
    const stop = onEndedWhyChange(listener)
    noteEndedWhy('everywhere')
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    noteEndedWhy('removed')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('is known for as long as the page is open in a browser that keeps nothing', () => {
    const refuse = () => {
      throw new Error('storage is blocked')
    }
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })
    noteEndedWhy('everywhere')
    expect(endedWhy()).toBe('everywhere')
    forgetEndedWhy()
    expect(endedWhy()).toBeNull()
  })
})
