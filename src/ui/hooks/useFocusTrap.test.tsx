import { useRef } from 'react'
import { act, render, fireEvent } from '@testing-library/react'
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

describe('useFocusTrap — a browser that moves focus by its own rules', () => {
  function Page() {
    const ref = useRef<HTMLDivElement>(null)
    useFocusTrap(ref, vi.fn())
    return (
      <>
        <button type="button">behind the sheet</button>
        <div ref={ref}>
          <h2 tabIndex={-1}>Sheet</h2>
          <button type="button">Close</button>
          <input aria-label="Name" />
          <select aria-label="Account">
            <option>Main</option>
          </select>
          <button type="button">Save</button>
        </div>
      </>
    )
  }
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

  it('brings focus back when a Tab from the last field leaves the sheet, as WebKit passing over buttons does', async () => {
    const { getByLabelText, getByText } = render(<Page />)
    getByLabelText('Account').focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    // WebKit's next stop after the select is not Save but whatever follows the sheet.
    getByText('behind the sheet').focus()
    await settle()
    expect(document.activeElement).toHaveTextContent('Close')
  })

  it('brings focus back to the far end when a Shift+Tab from the heading goes behind the sheet', async () => {
    const { getByText } = render(<Page />)
    getByText('Sheet').focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    getByText('behind the sheet').focus()
    await settle()
    expect(document.activeElement).toHaveTextContent('Save')
  })

  it('leaves focus alone when the Tab stays inside the sheet', async () => {
    const { getByLabelText } = render(<Page />)
    getByLabelText('Name').focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    getByLabelText('Account').focus()
    await settle()
    expect(document.activeElement).toBe(getByLabelText('Account'))
  })
})

describe('useFocusTrap — a sheet with nothing to focus', () => {
  function Empty() {
    const ref = useRef<HTMLDivElement>(null)
    useFocusTrap(ref, vi.fn())
    return (
      <>
        <button type="button">behind the sheet</button>
        <div ref={ref} tabIndex={-1} data-testid="sheet">
          <p>Only words</p>
        </div>
      </>
    )
  }

  it('keeps Tab on the sheet itself', () => {
    const { getByTestId } = render(<Empty />)
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    document.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(getByTestId('sheet'))
  })
})

describe('useFocusTrap — a trap opened over another', () => {
  type Popup = 'open' | 'leaving' | 'none'

  function Picker({ paused, onEscape }: { paused: boolean; onEscape: () => void }) {
    const ref = useRef<HTMLDivElement>(null)
    useFocusTrap(ref, onEscape, paused)
    return (
      <div ref={ref} role="dialog" aria-label="Picker">
        <button type="button">Earlier</button>
        <button type="button">Later</button>
      </div>
    )
  }

  // The sheet does not pause itself for the picker, as one that forgot `usePopoverTrapPause` would not.
  function Sheet({
    popup,
    onSheetEscape,
    onPickerEscape,
  }: {
    popup: Popup
    onSheetEscape: () => void
    onPickerEscape: () => void
  }) {
    const ref = useRef<HTMLDivElement>(null)
    useFocusTrap(ref, onSheetEscape)
    return (
      <>
        <div ref={ref}>
          <button type="button">Close</button>
          <button type="button">Save</button>
        </div>
        {popup === 'none' ? null : <Picker paused={popup === 'leaving'} onEscape={onPickerEscape} />}
      </>
    )
  }

  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

  function renderSheet() {
    const onSheetEscape = vi.fn()
    const onPickerEscape = vi.fn()
    const view = render(<Sheet popup="none" onSheetEscape={onSheetEscape} onPickerEscape={onPickerEscape} />)
    const show = (popup: Popup) =>
      view.rerender(<Sheet popup={popup} onSheetEscape={onSheetEscape} onPickerEscape={onPickerEscape} />)
    return { ...view, show, onSheetEscape, onPickerEscape }
  }

  it('leaves Tab to the trap opened last, though the one under it was not paused', async () => {
    const { show, getByRole } = renderSheet()
    show('open')
    const picker = getByRole('dialog', { name: 'Picker' })
    for (const shiftKey of [false, true, false, true]) {
      fireEvent.keyDown(document, { key: 'Tab', shiftKey })
      await settle()
      expect(picker.contains(document.activeElement)).toBe(true)
    }
  })

  it('lets Escape close only the trap opened last', () => {
    const { show, onSheetEscape, onPickerEscape } = renderSheet()
    show('open')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onPickerEscape).toHaveBeenCalledOnce()
    expect(onSheetEscape).not.toHaveBeenCalled()
  })

  it('gives the keys back to the trap under it while the one above is paused, as a leaving pop-up is', () => {
    const { show, onSheetEscape, onPickerEscape } = renderSheet()
    show('leaving')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onSheetEscape).toHaveBeenCalledOnce()
    expect(onPickerEscape).not.toHaveBeenCalled()
  })

  it('gives the keys back once the trap above has gone', () => {
    const { show, onSheetEscape } = renderSheet()
    show('open')
    show('none')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onSheetEscape).toHaveBeenCalledOnce()
  })
})
