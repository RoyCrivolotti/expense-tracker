import type { Mover } from '#src/engine/index.ts'
import { formatCentsCompact } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { NeedsCard } from '../shared/NeedsLine'
import { ChargesLine } from '../HistoryNote'
import type { ChargesState } from '#src/ui/useHistoryWatch.ts'
import { type Unsaved, unsavedLine } from '../unsavedMonths'
import styles from './overview.module.css'

/**
 * Flexible categories against their own 3-month average, biggest move first. `unsaved` is set offline when the month
 * or one of the three before has rows that are not on this device.
 */
export function MoversCard({
  movers,
  hasEarlierMonth,
  unsaved = null,
  charges = null,
}: {
  movers: Mover[]
  hasEarlierMonth: boolean
  unsaved?: Unsaved
  /** Set while the recurring charges are fetched or failed: which spending is flexible is worked out without them. */
  charges?: ChargesState
}) {
  const format = useMoneyFormat()
  if (unsaved) return <NeedsCard title="What changed">{unsavedLine(unsaved)}</NeedsCard>
  // With no month before, every category would be set against an average of nothing.
  if (!hasEarlierMonth || movers.length === 0) {
    return (
      <NeedsCard title="What changed" after={<ChargesLine state={hasEarlierMonth ? charges : null} />}>
        {hasEarlierMonth
          ? 'Nothing to compare: no flexible spending this month or in the months before.'
          : 'Shows once there is an earlier month to compare with.'}
      </NeedsCard>
    )
  }
  const maxDelta = Math.max(...movers.map((m) => Math.abs(m.deltaCents)), 1)

  return (
    <Card>
      <h3 className={styles.cardTitle}>What changed</h3>
      <ChargesLine state={charges} />
      <p className={styles.cardSub}>Flexible spending against your 3-month average.</p>
      <div className={styles.movers}>
        {movers.map((m) => {
          const up = m.deltaCents > 0
          const width = (Math.abs(m.deltaCents) / maxDelta) * 50
          return (
            <div key={m.categoryId} className={styles.moverRow}>
              <span className={styles.moverName}>{m.name}</span>
              <span className={styles.moverBar} aria-hidden>
                <i
                  className={up ? styles.moverUp : styles.moverDown}
                  style={{
                    width: `${width}%`,
                    [up ? 'left' : 'right']: '50%',
                  }}
                />
              </span>
              <span className={`${styles.moverAmt} ${up ? styles.neg : styles.pos}`}>
                {up ? '+' : '−'}
                {formatCentsCompact(Math.abs(m.deltaCents), format)}
              </span>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
