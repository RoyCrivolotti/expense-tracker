import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMotionDisabledForTests } from './motion'
import { OPENING_ANIMATION, resetOpeningAnimationForTests, useOpeningAnimation } from './openingAnimation'
import { lowerOpeningCover, raiseOpeningCover, resetOpeningCoverForTests } from './openingCover'

describe('useOpeningAnimation', () => {
  beforeEach(() => {
    setMotionDisabledForTests(false)
    resetOpeningAnimationForTests()
    resetOpeningCoverForTests()
  })
  afterEach(() => {
    setMotionDisabledForTests(true)
  })

  // With the trial switched off there is no opening to describe; the last test covers that case.
  describe.runIf(OPENING_ANIMATION)('with the trial on', () => {
    it('plays for the first shell and not for one mounted after it', () => {
      const first = renderHook(() => useOpeningAnimation())
      expect(first.result.current.opening).toBe(true)

      const second = renderHook(() => useOpeningAnimation())
      expect(second.result.current.opening).toBe(false)
    })

    it('waits while the opening screen covers the app, and plays once it has gone', () => {
      act(() => raiseOpeningCover())
      const first = renderHook(() => useOpeningAnimation())
      expect(first.result.current.opening).toBe(false)

      act(() => lowerOpeningCover())
      expect(first.result.current.opening).toBe(true)
    })

    it('keeps playing for the shell that started it when that shell draws again', () => {
      const first = renderHook(() => useOpeningAnimation())
      first.rerender()
      expect(first.result.current.opening).toBe(true)
    })

    it('is over for good once the shell ends it', () => {
      const first = renderHook(() => useOpeningAnimation())
      act(() => first.result.current.endOpening())
      expect(first.result.current.opening).toBe(false)

      first.rerender()
      expect(first.result.current.opening).toBe(false)
    })
  })

  it('does not play when motion is off', () => {
    setMotionDisabledForTests(true)
    expect(renderHook(() => useOpeningAnimation()).result.current.opening).toBe(false)
  })
})
