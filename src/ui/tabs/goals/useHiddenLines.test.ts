import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { makeScenario } from '#src/testing/factories.ts'
import { DRAFT_LINE, FROM_TODAY_LINE, openLineKey } from './hiddenLines'
import { useHiddenLines } from './useHiddenLines'

const a = makeScenario({ id: 1, name: 'A' })
const b = makeScenario({ id: 2, name: 'B' })

function setup(initial: { scenarios?: (typeof a)[]; loaded?: typeof a | null; dirty?: boolean } = {}) {
  return renderHook(
    ({ scenarios = [a, b], loaded = a, dirty = false }: typeof initial) => useHiddenLines(scenarios, loaded, dirty),
    { initialProps: initial },
  )
}
const toggle = (
  h: ReturnType<typeof setup>,
  key: number,
) => act(() => h.result.current.onToggleVisible(key))
const hidden = (h: ReturnType<typeof setup>) => [...h.result.current.hiddenIds].sort((x, y) => x - y)

describe('useHiddenLines', () => {
  it('hides and shows the open scenario, the edited line and the plan from today like any other', () => {
    const h = setup()
    for (const key of [1, 2, DRAFT_LINE, FROM_TODAY_LINE]) {
      toggle(h, key)
      expect(hidden(h)).toEqual([key])
      toggle(h, key)
      expect(hidden(h)).toEqual([])
    }
  })

  it('shows a scenario again when it is opened, and leaves the others as they were', () => {
    const h = setup()
    toggle(h, 2)
    toggle(h, FROM_TODAY_LINE)
    h.rerender({ loaded: b })
    expect(hidden(h)).toEqual([FROM_TODAY_LINE])
  })

  it('shows the one line left when the edits end, whichever of the two was hidden', () => {
    for (const key of [1, DRAFT_LINE]) {
      const h = setup({ dirty: true })
      toggle(h, key)
      expect(hidden(h)).toEqual([key])
      h.rerender({ dirty: false })
      expect(hidden(h)).toEqual([])
      h.unmount()
    }
  })

  it('keeps a hidden line hidden while edits go on and while nothing is opened', () => {
    const h = setup()
    toggle(h, 1)
    h.rerender({})
    expect(hidden(h)).toEqual([1])
    h.rerender({ dirty: true })
    expect(hidden(h)).toEqual([1])
  })

  it('forgets a line with its scenario, and hands back the same set while nothing changes', () => {
    const h = setup()
    toggle(h, 2)
    const before = h.result.current.hiddenIds
    h.rerender({ scenarios: [a, b, makeScenario({ id: 3 })] })
    expect(h.result.current.hiddenIds).toBe(before)
    h.rerender({ scenarios: [a] })
    expect(hidden(h)).toEqual([])
  })
})

describe('openLineKey', () => {
  it('is the scenario’s own while it is as saved, and the edited line’s otherwise', () => {
    expect(openLineKey(1, false)).toBe(1)
    expect(openLineKey(1, true)).toBe(DRAFT_LINE)
    expect(openLineKey(null, false)).toBe(DRAFT_LINE)
  })
})
