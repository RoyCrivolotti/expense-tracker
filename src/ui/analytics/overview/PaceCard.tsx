import type { SpendingPace } from '#src/engine/index.ts'
import { formatCentsCompact } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { PACE_NOTES } from '../analyticsCopy'
import { HowCalculated } from '../shared/HowCalculated'
import { NeedsCard } from '../shared/NeedsLine'
import { FetchingCharges } from '../HistoryNote'
import { type Unsaved, unsavedLine } from '../unsavedMonths'
import styles from './overview.module.css'

function fillClass(pace: SpendingPace): string {
  if (pace.flexibleSpentCents > pace.flexibleBudgetCents) return styles.meterOver!
  if (pace.flexibleSpentCents > pace.shouldBeTodayCents) return styles.meterWarn!
  return styles.meterOk!
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.kvRow}>
      <span>{label}</span>
      <span className={styles.kvValue}>{value}</span>
    </div>
  )
}

/** A refund-heavy month can sit below zero; the meter floor is still the left edge. */
function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}

/**
 * Flexible spending against the pace the budget implies. Fixed costs are counted
 * but stay out of the clock: rent on the 1st is not "ahead of pace".
 */
function PaceMeter({ pace, isFuture, fetching }: { pace: SpendingPace; isFuture: boolean; fetching: boolean }) {
  const format = useMoneyFormat()
  const pct = clamp01(pace.flexibleSpentCents / pace.flexibleBudgetCents)
  const tickPct = clamp01(pace.shouldBeTodayCents / pace.flexibleBudgetCents)
  const ghostPct =
    pace.lastMonthSameDayCents !== null ? clamp01(pace.lastMonthSameDayCents / pace.flexibleBudgetCents) : null
  const closedNote = isFuture
    ? 'Not started — the pace clock only runs while a month is open.'
    : 'Closed month — the pace clock only runs while a month is open.'

  return (
    <Card>
      <h3 className={styles.cardTitle}>Flexible spending pace</h3>
      <FetchingCharges show={fetching} />
      <p className={styles.cardSub}>
        {pace.open ? `Day ${pace.dayOfMonth} of ${pace.daysInMonth} — fixed costs are counted separately.` : closedNote}
      </p>
      <div className={styles.paceNumber}>
        {formatCentsCompact(pace.flexibleSpentCents, format)}
        <span className={styles.paceOf}> of {formatCentsCompact(pace.flexibleBudgetCents, format)}</span>
      </div>
      <div className={styles.meter}>
        <div className={`${styles.meterFill} ${fillClass(pace)}`} style={{ width: `${pct * 100}%` }} />
        {pace.open && (
          <div
            className={styles.meterTick}
            style={{ left: `${tickPct * 100}%` }}
            title="Where an even pace sits today"
          />
        )}
        {ghostPct !== null && (
          <div className={styles.meterGhost} style={{ left: `${ghostPct * 100}%` }} title="Last month, same days" />
        )}
      </div>
      <div className={styles.kvList}>
        {pace.open && <Row label="Should be today" value={formatCentsCompact(pace.shouldBeTodayCents, format)} />}
        {pace.open && (
          <Row label="At this pace, month ends near" value={formatCentsCompact(pace.projectedCents, format)} />
        )}
        {pace.lastMonthSameDayCents !== null && (
          <Row
            label={pace.open ? 'Last month, same days' : 'Month before, whole month'}
            value={formatCentsCompact(pace.lastMonthSameDayCents, format)}
          />
        )}
        <Row label="Fixed costs so far" value={formatCentsCompact(pace.fixedSpentCents, format)} />
      </div>
      <HowCalculated notes={PACE_NOTES} />
    </Card>
  )
}

/**
 * `unsaved` is set offline when the month or the one before has rows that are not on this device. `fetching` is set
 * while the recurring charges are read: the fixed costs, and so the flexible budget, are worked out without them.
 */
export function PaceCard({
  pace,
  isFuture,
  unsaved = null,
  fetching = false,
}: {
  pace: SpendingPace
  isFuture: boolean
  unsaved?: Unsaved
  fetching?: boolean
}) {
  if (unsaved) return <NeedsCard title="Flexible spending pace">{unsavedLine(unsaved)}</NeedsCard>
  if (pace.flexibleBudgetCents <= 0) {
    return (
      <NeedsCard
        title="Flexible spending pace"
        after={<FetchingCharges show={fetching && pace.totalBudgetCents > 0} />}
      >
        {pace.totalBudgetCents <= 0
          ? 'Shows once your categories have monthly budgets.'
          : 'Your fixed costs already use up your monthly budget.'}
      </NeedsCard>
    )
  }
  return <PaceMeter pace={pace} isFuture={isFuture} fetching={fetching} />
}
