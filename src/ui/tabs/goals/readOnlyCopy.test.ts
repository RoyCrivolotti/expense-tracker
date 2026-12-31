import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { keepEditsHint, readOnlyAssumptions, readOnlyScenarioNote, useUnsubscribed } from './readOnlyCopy'

const connectivity = vi.hoisted(() => ({ now: { barred: false, onCopy: false } }))
vi.mock('#src/ui/hooks/useConnectivityState.ts', () => ({ useConnectivityState: () => connectivity.now }))

describe('what Goals says where nothing can be saved', () => {
  it('names the subscription, in Roy’s words, where that is why', () => {
    expect(readOnlyScenarioNote(false, true)).toBe('Without a subscription, scenarios can’t be saved.')
    expect(readOnlyScenarioNote(true, true)).toBe(
      'Without a subscription, these changes can’t be saved. They are lost when you leave Goals or reload.',
    )
    expect(readOnlyAssumptions(true)).toBe('Without a subscription, assumptions can’t be changed.')
    expect(keepEditsHint(false, false, true)).toBe('Without a subscription, they can’t be saved.')
  })

  it('says a read-only session as before offline or on a saved copy', () => {
    expect(readOnlyScenarioNote(false)).toBe('This session is read-only, so scenarios cannot be saved.')
    expect(readOnlyScenarioNote(true)).toBe(
      'This session is read-only, so these changes cannot be saved. They are lost when you leave Goals or reload.',
    )
    expect(readOnlyAssumptions(false)).toBe('This session is read-only, so assumptions cannot be changed.')
    expect(keepEditsHint(false, true)).toBe('This session is read-only, so they cannot be saved.')
  })

  it('leaves the way to keep edits as it is where they can be saved', () => {
    expect(keepEditsHint(true, true, true)).toBe('Save the draft as a new scenario first to keep them.')
    expect(keepEditsHint(true, false)).toBe('Save changes first to keep them.')
  })
})

describe('whether Goals names the subscription', () => {
  it('only when the server barred writing, never on a saved copy, which is a read-only session whatever the reason', () => {
    const named = (
      barred: boolean,
      onCopy: boolean,
    ) => {
      connectivity.now = { barred, onCopy }
      return renderHook(() => useUnsubscribed()).result.current
    }
    expect(named(true, false)).toBe(true)
    expect(named(true, true)).toBe(false)
    expect(named(false, false)).toBe(false)
  })
})
