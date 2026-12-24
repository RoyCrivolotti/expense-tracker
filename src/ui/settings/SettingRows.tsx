import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Card, SectionTitle } from '../components/primitives'
import { ChevronIcon } from '../icons'
import styles from './SettingRows.module.css'

/**
 * A group of settings, one line each: the name on the left and the current value on the right.
 * A chevron marks a row that opens a picker; a row without one is edited where it stands or only
 * shows a value. The footer holds what the group needs said, under the card.
 */
export function SettingGroup({
  title,
  footer,
  children,
}: {
  title?: string | undefined
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <>
      {title && <SectionTitle>{title}</SectionTitle>}
      <Card className={title ? undefined : styles.untitled}>
        <div className={styles.rows}>{children}</div>
      </Card>
      {footer && <SettingFooter>{footer}</SettingFooter>}
    </>
  )
}

/** The lines under a group, for a caller that puts something between the group and them. */
export function SettingFooter({ children }: { children: ReactNode }) {
  return <div className={styles.footer}>{children}</div>
}

export interface SelectRowOption {
  value: string
  /** What the phone's own picker lists. */
  label: string
  /** What the row shows once chosen, when the picker's label is too long for a line. */
  short?: string | undefined
}

/**
 * A row whose value is chosen from a list. The page's own select covers the whole row, unseen, so a
 * tap anywhere on it opens the phone's picker, and a keyboard and a screen reader reach a select.
 */
export function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: SelectRowOption[]
  onChange: (value: string) => void
}) {
  const nameId = useId()
  const chosen = options.find((o) => o.value === value)
  const shown = chosen ? (chosen.short ?? chosen.label) : ''
  return (
    <div className={`${styles.row} ${styles.opens}`}>
      <span id={nameId} className={styles.name}>
        {label}
      </span>
      <span className={styles.end}>
        <span className={styles.value} aria-hidden="true">
          {shown}
        </span>
        <ChevronIcon className={styles.chevron} aria-hidden="true" />
      </span>
      <select
        className={styles.select}
        aria-labelledby={nameId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/**
 * A row that opens a picker of its own: `control` is the button that opens it, given
 * `controlClassName` so that it shows as the row's value and takes a tap anywhere on the row.
 */
export function PickerRow({ label, control }: { label: string; control: (controlClassName: string) => ReactNode }) {
  return (
    <div className={`${styles.row} ${styles.opens}`}>
      <span className={styles.name}>{label}</span>
      <span className={styles.end}>
        {control(styles.pickerValue ?? '')}
        <ChevronIcon className={styles.chevron} aria-hidden="true" />
      </span>
    </div>
  )
}

/** A row whose value is typed where it stands. */
export function TextRow({
  label,
  value,
  placeholder,
  maxLength,
  autoComplete,
  onChange,
  onBlur,
}: {
  label: string
  value: string
  placeholder?: string | undefined
  maxLength?: number | undefined
  autoComplete?: string | undefined
  onChange: (value: string) => void
  onBlur: () => void
}) {
  return (
    <label className={`${styles.row} ${styles.fieldRow}`}>
      <span className={`${styles.name} ${styles.fieldName}`}>{label}</span>
      <input
        className={styles.input}
        type="text"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
    </label>
  )
}

/** A row that only shows a value. */
export function ValueRow({ label, children }: { label: string; children: string }) {
  return (
    <div className={styles.row}>
      <span className={styles.name}>{label}</span>
      <span className={styles.end}>
        <span className={styles.value}>{children}</span>
      </span>
    </div>
  )
}

/**
 * A row that does something when tapped, named in the link colour. `opens` draws a chevron for a row
 * that opens something (a sheet, the setup, the phone's file chooser); a row that acts where it is,
 * such as a download, has none.
 */
export function ActionRow({
  children,
  opens = false,
  className,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & { opens?: boolean }) {
  return (
    <button type="button" {...button} className={[styles.row, styles.action, className].filter(Boolean).join(' ')}>
      <span className={styles.actionName}>{children}</span>
      {opens && <ChevronIcon className={styles.chevron} aria-hidden="true" />}
    </button>
  )
}
