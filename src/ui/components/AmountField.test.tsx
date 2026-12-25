import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MoneyFormat } from '#src/domain/engine/money.ts'
import { AmountField } from './AmountField'
import { AMOUNT_STEPS, fitAmount, type AmountStep } from './amountFit'

const EUR: MoneyFormat = { locale: 'de-DE', symbol: '€', symbolPosition: 'suffix', decimalSeparator: ',' }
const USD: MoneyFormat = { locale: 'en-US', symbol: '$', symbolPosition: 'prefix', decimalSeparator: '.' }

function renderField(
  format: MoneyFormat,
  value = '',
) {
  const onChange = vi.fn()
  const view = render(<AmountField value={value} format={format} onChange={onChange} />)
  return { ...view, onChange, input: screen.getByRole('textbox') }
}

describe('AmountField', () => {
  it('is named with its currency, which a screen reader hears once', () => {
    const { container } = renderField(EUR, '27,80')
    expect(screen.getByRole('textbox', { name: 'Amount (€)' })).toHaveValue('27,80')
    // The drawn symbol is beside the number for the eye only.
    const drawn = Array.from(container.querySelectorAll('span')).filter(
      (el) => el.children.length === 0 && el.textContent === '€',
    )
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toHaveAttribute('aria-hidden', 'true')
  })

  it('draws the symbol after the number for a format that writes it after', () => {
    const { container, input } = renderField(EUR)
    const symbol = container.querySelector('[aria-hidden="true"]')!
    expect(input.compareDocumentPosition(symbol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('draws the symbol before the number for a format that writes it before', () => {
    const { container, input } = renderField(USD)
    const symbol = container.querySelector('[aria-hidden="true"]')!
    expect(symbol).toHaveTextContent('$')
    expect(input.compareDocumentPosition(symbol) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Amount ($)' })).toBeInTheDocument()
  })

  it('shows an empty amount in the decimal mark of the format', () => {
    expect(renderField(EUR).input).toHaveAttribute('placeholder', '0,00')
  })

  it('shows an empty amount with a point where the format uses one', () => {
    expect(renderField(USD).input).toHaveAttribute('placeholder', '0.00')
  })

  it.each(['27,80', '1.234,56', '2500.75', '-12', '0', '  9 ', '99999999999,99'])(
    'hands on %j exactly as typed',
    (typed) => {
      const { input, onChange } = renderField(EUR)
      fireEvent.change(input, { target: { value: typed } })
      expect(onChange).toHaveBeenLastCalledWith(typed)
    },
  )

  it('keeps the keypad a decimal one, off autofill, and the field required', () => {
    const { input } = renderField(EUR)
    expect(input).toHaveAttribute('inputmode', 'decimal')
    expect(input).toHaveAttribute('autocomplete', 'off')
    expect(input).toBeRequired()
  })
})

describe('fitAmount', () => {
  /** A field whose text is `widths[step]` wide at each size, in a field `room` wide. */
  function field(
    widths: Record<AmountStep, number>,
    room: number,
  ) {
    const line = document.createElement('span')
    const input = document.createElement('input')
    line.append(input)
    Object.defineProperty(input, 'clientWidth', { get: () => room })
    Object.defineProperty(input, 'scrollWidth', {
      get: () => Math.max(room, widths[(line.dataset.size ?? 'large') as AmountStep]),
    })
    return { line, input }
  }
  const WIDE = { large: 300, medium: 240, small: 180, smaller: 150, smallest: 120 }

  it.each([
    [320, 'large'],
    [250, 'medium'],
    [200, 'small'],
    [160, 'smaller'],
    [130, 'smallest'],
  ] as const)('in a field %ipx wide, draws a 300px amount %s', (room, step) => {
    const { line, input } = field(WIDE, room)
    expect(fitAmount(line, input)).toBe(step)
    expect(line.dataset.size).toBe(step)
  })

  it('takes the two pixels WebKit adds for the caret as fitting', () => {
    const { line, input } = field({ ...WIDE, large: 302 }, 300)
    expect(fitAmount(line, input)).toBe('large')
  })

  it('stays at the smallest size when even that is too wide', () => {
    const { line, input } = field(WIDE, 100)
    expect(fitAmount(line, input)).toBe('smallest')
  })

  it('goes back up when the amount gets shorter again', () => {
    const widths = { ...WIDE }
    const { line, input } = field(widths, 200)
    expect(fitAmount(line, input)).toBe('small')
    Object.assign(widths, { large: 150, medium: 120, small: 90, smaller: 75, smallest: 60 })
    expect(fitAmount(line, input)).toBe('large')
  })

  it('is applied to the field as soon as it is drawn', () => {
    const { container } = renderField(EUR, '27,80')
    expect(container.querySelector('[data-size]')).toHaveAttribute('data-size', AMOUNT_STEPS[0])
  })
})
