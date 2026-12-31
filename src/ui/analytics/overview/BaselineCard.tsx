import type { SpendingBaseline } from '#src/engine/index.ts'
import { formatCents, formatCentsCompact } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { baselineAnnualCents } from '#src/ui/tabs/goals/goalsView.ts'
import { BASELINE_NOTES } from '../analyticsCopy'
import { HowCalculated } from '../shared/HowCalculated'
import { ChangeChip } from '../shared/ChangeChip'
import { NeedsCard } from '../shared/NeedsLine'
import styles from './overview.module.css'

function Row({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={styles.kvRow}>
      <span>
        {label}
        {hint ? <span className={styles.kvHint}> {hint}</span> : null}
      </span>
      <span className={styles.kvValue}>{value}</span>
    </div>
  )
}

/**
 * What the press does, said before it, then the button. The figure is in full, cents and all, so it
 * reads the same as the box it lands in.
 */
function UseInGoals({
  monthlyCents,
  onUseInGoals,
}: {
  monthlyCents: number
  onUseInGoals: (monthlyCents: number) => void
}) {
  const format = useMoneyFormat()
  const figure = <span className={styles.figure}>{formatCents(baselineAnnualCents(monthlyCents), format)}</span>
  return (
    <>
      <p className={styles.useInGoalsNote}>
        Opens your plan in Goals with Annual spend at FI set to {figure} (12 × your typical month, the mean). Nothing
        changes until you save there.
      </p>
      <button type="button" className={styles.useInGoals} onClick={() => onUseInGoals(monthlyCents)}>
        Try {figure} a year in Goals
      </button>
    </>
  )
}

/**
 * What a year really costs, measured: the number Goals assumes, next to the
 * number the transactions prove. The button opens the scenario editor with the
 * measured spend prefilled as an unsaved draft: the save stays the user's.
 */
export function BaselineCard({
  baseline,
  onUseInGoals,
}: {
  /** Null until a month before the one viewed has closed with spending. */
  baseline: SpendingBaseline | null
  onUseInGoals?: ((monthlyCents: number) => void) | undefined
}) {
  const format = useMoneyFormat()
  if (!baseline) {
    return <NeedsCard title="Spending baseline">Shows once a month before this one has closed with spending.</NeedsCard>
  }
  const compact = (cents: number) => formatCentsCompact(cents, format)
  return (
    <Card>
      <h3 className={styles.cardTitle}>Spending baseline</h3>
      <p className={styles.cardSub}>
        Measured over the {baseline.months.length} {baseline.months.length === 1 ? 'month' : 'months'} of history before
        this one, up to 12. A trailing average, not a calendar year.
      </p>
      <p className={styles.cardSub}>
        It is what you really spend, to set against the plan&apos;s &quot;Annual spend at FI&quot; in Goals.
      </p>
      <div className={styles.kvList}>
        <Row label="Trailing spend, total" value={compact(baseline.totalCents)} />
        <Row label="Typical month, mean" value={compact(baseline.meanMonthlyCents)} />
        <Row label="Typical month, median" value={compact(baseline.medianMonthlyCents)} />
        <Row
          label="After instalments end"
          hint="(plans finishing within a year)"
          value={compact(baseline.runRateAfterInstallmentsCents)}
        />
        {baseline.planMonthlyCents !== null && (
          <div className={`${styles.kvRow} ${styles.kvRowFolds}`}>
            <span>Goals plan assumes</span>
            <span className={`${styles.kvValue} ${styles.kvFigures}`}>
              {compact(baseline.planMonthlyCents)}{' '}
              <ChangeChip value={baseline.meanMonthlyCents} baseline={baseline.planMonthlyCents} upGood={false} />
            </span>
          </div>
        )}
      </div>
      {onUseInGoals && <UseInGoals monthlyCents={baseline.meanMonthlyCents} onUseInGoals={onUseInGoals} />}
      <HowCalculated notes={BASELINE_NOTES} />
    </Card>
  )
}
