import { useRef } from 'react'
import { render, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SegmentedControl } from '../components/SegmentedControl'
import { useFocusTrap, useTrapOverAll } from './useFocusTrap'

function TrapHarness({ hiddenFirst }: { hiddenFirst: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, vi.fn())
  return (
    <div ref={ref}>
      {/* A mounted-but-hidden sibling (e.g. the hidden batch form behind a single one)
       * sits first in DOM order — initial focus and Tab-cycling must skip it. */}
      <div hidden={hiddenFirst}>
        <input aria-label="hidden field" />
      </div>
      <button type="button">visible button</button>
    </div>
  )
}

describe('useFocusTrap — hidden descendants', () => {
  it('sends initial focus to the first visible focusable, skipping a hidden sibling', () => {
    render(<TrapHarness hiddenFirst />)
    expect(document.activeElement).toHaveTextContent('visible button')
  })

  it('includes a sibling once it is no longer hidden', () => {
    const { rerender } = render(<TrapHarness hiddenFirst />)
    // Focus starts on "visible button" (the only focusable while the sibling is
    // hidden). Un-hide the sibling, then Tab forward from the last (only) item —
    // the trap wraps around to `focusables[0]`, which is now that sibling instead
    // of the button, proving it re-entered the scan once no longer hidden.
    rerender(<TrapHarness hiddenFirst={false} />)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toHaveAttribute('aria-label', 'hidden field')
  })
})

describe('useFocusTrap — a segmented control inside the trap', () => {
  // Only the selected radio is a tab stop; the others are tabindex -1. A trap that counted
  // them would think the last radio was where Tab ends, which no Tab press can reach.
  function TrapWithRadios() {
    const ref = useRef<HTMLDivElement>(null)
    useFocusTrap(ref, vi.fn())
    return (
      <div ref={ref}>
        <button type="button">close</button>
        <SegmentedControl
          ariaLabel="Period"
          value="b"
          onChange={vi.fn()}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
            { value: 'c', label: 'C' },
          ]}
        />
      </div>
    )
  }

  it('wraps Tab from the one radio that is a tab stop', () => {
    const { getByRole } = render(<TrapWithRadios />)
    getByRole('radio', { name: 'B' }).focus()
    const notPrevented = fireEvent.keyDown(document, { key: 'Tab' })
    expect(notPrevented).toBe(false)
    expect(document.activeElement).toHaveTextContent('close')
  })

  it('sends Shift+Tab from the first control to that same radio', () => {
    const { getByRole } = render(<TrapWithRadios />)
    expect(document.activeElement).toHaveTextContent('close')
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(getByRole('radio', { name: 'B' }))
  })
})

function Pair({ trapped }: { trapped: boolean }) {
  return (
    <>
      <button type="button">trigger</button>
      <button type="button">elsewhere</button>
      {trapped ? <TrapHarness hiddenFirst={false} /> : null}
    </>
  )
}

describe('useFocusTrap — giving focus back', () => {
  it('returns focus to what had it before the trap opened', () => {
    const { rerender, getByText } = render(<Pair trapped={false} />)
    getByText('trigger').focus()

    rerender(<Pair trapped />)
    expect(document.activeElement).not.toBe(getByText('trigger'))

    rerender(<Pair trapped={false} />)
    expect(document.activeElement).toBe(getByText('trigger'))
  })

  it('leaves focus where it has gone since, when the trap is held past a hand-over', () => {
    // A sheet now stays mounted for a moment after it is closed. If something else took
    // focus in that moment, taking it back would drop a keyboard the person just raised.
    const { rerender, getByText } = render(<Pair trapped={false} />)
    getByText('trigger').focus()
    rerender(<Pair trapped />)

    getByText('elsewhere').focus()
    rerender(<Pair trapped={false} />)

    expect(document.activeElement).toBe(getByText('elsewhere'))
  })

  function TrapWithAutoFocus() {
    const ref = useRef<HTMLDivElement>(null)
    useFocusTrap(ref, vi.fn())
    return (
      <div ref={ref}>
        <button type="button">close</button>
        {/* Every transaction form autofocuses its amount field. React applies this
         * during commit, before any passive effect (including this trap's own) runs. */}
        <input aria-label="amount" autoFocus />
      </div>
    )
  }

  function PairWithAutoFocus({ trapped }: { trapped: boolean }) {
    return (
      <>
        <button type="button">trigger</button>
        {trapped ? <TrapWithAutoFocus /> : null}
      </>
    )
  }

  it('returns focus to the real trigger even when something inside the trap autofocuses itself', () => {
    const { rerender, getByText } = render(<PairWithAutoFocus trapped={false} />)
    getByText('trigger').focus()

    rerender(<PairWithAutoFocus trapped />)
    // The trap's own initial-focus effect wins out over autoFocus and lands on the first
    // focusable (close), not the input — confirms autoFocus is genuinely in the mix here,
    // not that it silently no-opped in jsdom.
    expect(document.activeElement).toHaveTextContent('close')

    rerender(<PairWithAutoFocus trapped={false} />)
    expect(document.activeElement).toBe(getByText('trigger'))
  })
})

describe('useFocusTrap — a dialog over all others', () => {
  function Sheet({ name, onEscape, overAll = false }: { name: string; onEscape: () => void; overAll?: boolean }) {
    const ref = useRef<HTMLDivElement>(null)
    useTrapOverAll(ref, overAll)
    useFocusTrap(ref, onEscape)
    return (
      <div ref={ref}>
        <button type="button">{name}</button>
      </div>
    )
  }

  it('takes the keys from the sheets under it, which do not know of it, and gives them back', () => {
    const form = vi.fn()
    const over = vi.fn()
    const both = (open: boolean) => (
      <>
        <Sheet name="form" onEscape={form} />
        {open ? <Sheet name="over" onEscape={over} overAll /> : null}
      </>
    )
    const { rerender } = render(both(true))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(over).toHaveBeenCalledOnce()
    expect(form).not.toHaveBeenCalled()

    rerender(both(false))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(form).toHaveBeenCalledOnce()
  })
})
