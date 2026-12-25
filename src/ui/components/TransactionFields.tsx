import { useRef, type ReactNode } from 'react'
import { useRadioGroupKeys } from '../hooks/useRadioGroupKeys'
import type { TypeChoice } from './transactionTypes'
import styles from './TransactionForm.module.css'

export function Field({
  label,
  children,
  as = 'label',
}: {
  label: string
  children: ReactNode
  /**
   * A <label> forwards a click anywhere in it — including the caption text —
   * to its wrapped control (that's how "click a checkbox's label" works).
   * NativeDateOverlay opens the native picker on click, so wrapping it in a
   * <label> means clicking the "Date"/"Budget month" caption also opens the
   * picker, not just the pill. Use 'div' there — it drops the implicit
   * label/control association (compensate with NativeDateOverlay's own
   * `ariaLabel`), scoping the click-to-open surface to the pill itself.
   */
  as?: 'label' | 'div'
}) {
  const Tag = as
  return (
    <Tag className={styles.field}>
      <span className={styles.label}>{label}</span>
      {children}
    </Tag>
  )
}

/**
 * The kind of payment, one of a few: a radio group, as the app's other choices are, so a screen reader hears the group's
 * name and which one is chosen, and the arrow keys move the choice within it (useRadioGroupKeys).
 */
export function TypeSelector<T extends TypeChoice>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (t: T) => void
}) {
  const group = useRef<HTMLDivElement>(null)
  const selected = options.findIndex((t) => t.value === value)
  const { stop, onKeyDown } = useRadioGroupKeys({
    groupRef: group,
    count: options.length,
    selected,
    onSelect: (index) => {
      const option = options[index]
      if (option && option.value !== value) onChange(option.value)
    },
  })
  return (
    <div ref={group} className={styles.types} role="radiogroup" aria-label="Type" onKeyDown={onKeyDown}>
      {options.map((t, i) => (
        <button
          key={t.value}
          type="button"
          role="radio"
          aria-checked={value === t.value}
          tabIndex={i === stop ? 0 : -1}
          data-type={t.value}
          className={`${styles.typeBtn} ${value === t.value ? styles.typeActive : ''}`}
          onClick={() => onChange(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}
