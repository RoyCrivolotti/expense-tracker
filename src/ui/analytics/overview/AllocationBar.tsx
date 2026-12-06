import type { Allocation } from '#src/engine/index.ts'
import { formatCentsCompact } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { ALLOCATION_NOTES } from '../analyticsCopy'
import { HowCalculated } from '../shared/HowCalculated'
import { NeedsCard } from '../shared/NeedsLine'
import { ChargesLine } from '../HistoryNote'
import type { ChargesState } from '#src/ui/useHistoryWatch.ts'
import { type Unsaved, unsavedLine } from '../unsavedMonths'
import styles from './overview.module.css'

interface Segment {
  key: string
  label: string
  cents: number
  cls: string
}

function segmentsOf(a: Allocation): Segment[] {
  return [
    { key: 'fixed', label: 'Fixed', cents: a.fixedCents, cls: styles.segFixed! },
    { key: 'flexible', label: 'Flexible', cents: a.flexibleCents, cls: styles.segFlexible! },
    { key: 'invested', label: 'Invested', cents: a.investedCents, cls: styles.segInvested! },
    { key: 'left', label: 'Left over', cents: Math.max(0, a.leftoverCents), cls: styles.segLeft! },
  ].filter((s) => s.cents > 0)
}

/** One bar, four buckets: where the month's income went. */
export function AllocationBar({
  allocation,
  throughDay,
  unsaved = null,
  charges = null,
}: {
  allocation: Allocation
  /** Days of the open month counted so far, or null for a whole month. */
  throughDay: number | null
  /** Set when the month's rows are not on this device, offline: the split needs each row. */
  unsaved?: Unsaved
  /** Set while the recurring charges are fetched or failed: the split of fixed from flexible is worked out without them. */
  charges?: ChargesState
}) {
  const format = useMoneyFormat()
  if (unsaved) return <NeedsCard title="Where the income went">{unsavedLine(unsaved)}</NeedsCard>
  if (allocation.incomeCents <= 0) {
    return <NeedsCard title="Where the income went">Shows once this month has income.</NeedsCard>
  }
  const segments = segmentsOf(allocation)
  const pct = (cents: number) => (cents / allocation.incomeCents) * 100

  return (
    <Card>
      <h3 className={styles.cardTitle}>Where the income went</h3>
      <ChargesLine state={charges} />
      <p className={styles.cardSub}>
        {throughDay === null
          ? `Of ${formatCentsCompact(allocation.incomeCents, format)} income this month.`
          : `Of ${formatCentsCompact(allocation.incomeCents, format)} income in the first ${throughDay} days.`}
      </p>
      <div className={styles.alloc} role="img" aria-label="Income split into fixed, flexible, invested and left over">
        {segments.map((s) => (
          <div key={s.key} className={s.cls} style={{ width: `${pct(s.cents)}%` }} />
        ))}
      </div>
      <div className={styles.allocList}>
        {segments.map((s) => (
          <div key={s.key} className={styles.allocRow}>
            <span className={`${styles.allocSwatch} ${s.cls}`} />
            <span className={styles.allocName}>{s.label}</span>
            <span className={styles.allocPct}>{pct(s.cents).toFixed(0)}%</span>
            <span className={styles.kvValue}>{formatCentsCompact(s.cents, format)}</span>
          </div>
        ))}
        {allocation.overspent && (
          <p className={styles.allocOver}>
            This month spent {formatCentsCompact(-allocation.leftoverCents, format)} more than it earned.
          </p>
        )}
      </div>
      <HowCalculated notes={ALLOCATION_NOTES} />
    </Card>
  )
}
