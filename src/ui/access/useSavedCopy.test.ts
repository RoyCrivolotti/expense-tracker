import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ACCESS_ANSWER_MS } from '#src/data/answerLimits.ts'
import type { SavedCopy } from '#src/data/savedCopy.ts'
import { useSavedCopy } from './useSavedCopy'

const savedCopyHere = vi.hoisted(() => vi.fn<() => Promise<SavedCopy | null>>())
vi.mock('#src/data/savedCopy.ts', () => ({ savedCopyHere }))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('counts a look-up that does not come back as no copy, and not before it has had its time', async () => {
  savedCopyHere.mockReturnValue(new Promise(() => undefined))
  const { result } = renderHook(() => useSavedCopy(true))
  await act(() => vi.advanceTimersByTimeAsync(ACCESS_ANSWER_MS - 1))
  expect(result.current).toBeUndefined()
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(result.current).toBeNull()
})
