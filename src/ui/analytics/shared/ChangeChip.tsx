import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { changeOf, changeSize, isGood } from './change'
import styles from './shared.module.css'

interface Props {
  /** Current value: cents, or a 0–1 rate with kind 'rate'. */
  value: number
  /** Comparison value, or null when history doesn't reach. */
  baseline: number | null
  /** Whether a rise is the good direction (income yes, spending no). */
  upGood: boolean
  kind?: 'money' | 'rate'
}

/** The change against a named baseline: direction, size, and whether that is good. */
export function ChangeChip({ value, baseline, upGood, kind = 'money' }: Props) {
  const format = useMoneyFormat()
  const change = changeOf(value, baseline, kind)
  if (change.kind === 'none') return <span className={styles.chip}>no comparison</span>
  if (change.kind === 'flat') return <span className={styles.chip}>flat</span>
  if (change.kind === 'new') return <span className={styles.chip}>new</span>
  const tone = isGood(change, upGood) ? styles.chipGood : styles.chipBad
  return (
    <span
      className={`${styles.chip} ${tone}`}
    >{`${change.kind === 'up' ? '▲' : '▼'} ${changeSize(change, format)}`}</span>
  )
}
