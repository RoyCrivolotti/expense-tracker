import { useEffect, useLayoutEffect, useRef } from 'react'
import type { MoneyFormat } from '#src/domain/engine/money.ts'
import { fitAmount } from './amountFit'
import styles from './AmountField.module.css'

/**
 * The payment's amount, the largest thing in the sheet. The currency is drawn beside the number on the side the
 * format puts it, and said once, in the field's name: the drawn symbol is hidden from a screen reader. The name is the
 * field's own rather than hidden text in the label, which a check for clipped text would read as cut. What is typed
 * is kept exactly as typed; reading it is the form's job.
 */
export function AmountField({
  value,
  format,
  onChange,
}: {
  value: string
  format: MoneyFormat
  onChange: (value: string) => void
}) {
  const band = useRef<HTMLLabelElement>(null)
  const line = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  // The size is set on the element, not rendered: it is measured from what the browser lays out, after each change.
  const fit = () => {
    if (line.current && input.current) fitAmount(line.current, input.current)
  }
  useLayoutEffect(fit, [value])
  // A turn of the phone or a change of text size changes the room.
  useEffect(() => {
    if (!band.current || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(fit)
    observer.observe(band.current)
    return () => observer.disconnect()
  }, [])
  const symbol = (
    <span className={styles.symbol} aria-hidden="true">
      {format.symbol}
    </span>
  )
  return (
    <label ref={band} className={styles.amount}>
      <span ref={line} className={styles.line}>
        {format.symbolPosition === 'prefix' && symbol}
        {/* Not focused on opening: the sheet first shows the whole payment, and a keyboard comes up for a tap. */}
        <input
          ref={input}
          className={styles.input}
          aria-label={`Amount (${format.symbol})`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder={`0${format.decimalSeparator}00`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
        />
        {format.symbolPosition === 'suffix' && symbol}
      </span>
    </label>
  )
}
