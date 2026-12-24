import { fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOUBLE_TAP_MS } from '../capture/doubleTap'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { WhereToBuy } from './WhereToBuy'

const first = { provider: 'google', email: 'name@example.com' }

function open() {
  const onClose = vi.fn()
  render(<WhereToBuy kind="buy" first={first} looked={null} onSubscribed={vi.fn()} onClose={onClose} />)
  const shade = screen.getByRole('alertdialog').parentElement!
  return { onClose, shade }
}

describe('where to buy, in a browser', () => {
  afterEach(() => vi.restoreAllMocks())

  it('takes no tap on the shade around it while it opens: the rest of the double tap that opened it', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const { onClose, shade } = open()

    now.mockReturnValue(1_000 + DOUBLE_TAP_MS - 1)
    fireEvent.click(shade, { detail: 1 })
    expect(onClose).not.toHaveBeenCalled()

    now.mockReturnValue(1_000 + DOUBLE_TAP_MS)
    fireEvent.click(shade, { detail: 1 })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('still closes at once with Not now and with Escape', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const { onClose } = open()

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

/** A form open under the sheet, which did not open it and so cannot stand its own keys down. */
function FormUnder({ onEscape }: { onEscape: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, onEscape)
  return (
    <div ref={ref} role="dialog" aria-label="Edit transaction">
      <input aria-label="Description" />
    </div>
  )
}

describe('where to buy, over a form', () => {
  it('takes Escape for itself: the form under it neither closes nor asks to discard', () => {
    const form = vi.fn()
    const onClose = vi.fn()
    render(
      <>
        <FormUnder onEscape={form} />
        <WhereToBuy kind="buy" first={first} looked={null} onSubscribed={vi.fn()} onClose={onClose} />
      </>,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
    expect(form).not.toHaveBeenCalled()
  })
})
