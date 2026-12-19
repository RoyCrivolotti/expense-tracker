import { useState } from 'react'
import { ChunkBoundary } from '#src/ui/components/ChunkBoundary.tsx'
import { RetryButton } from '#src/ui/components/ChunkFallbacks.tsx'
import { ChartShell } from './ChartShell'
import type { SpreadChartProps } from './SpreadChart'
import { spreadChart } from './spreadChartChunk'
import styles from '../goals.module.css'

/**
 * The spread card, loaded when it is first near the screen. If its code does not load, only the card says so: it
 * is fetched on its own, after the page, so a failure there must not take the rest of the page with it.
 */
export function LazySpreadChart(props: SpreadChartProps) {
  const embedded = props.embedded ?? false
  // A card that starts far from the screen does not even fetch its code until it has been near once.
  const [seen, setSeen] = useState(!props.paused)
  if (!props.paused && !seen) setSeen(true)
  const waiting = (
    <ChartShell embedded={embedded}>
      <h3 className={styles.chartTitle}>How far luck could move the plan</h3>
      <p className={styles.chartHint}>Working it out…</p>
    </ChartShell>
  )
  if (!seen) return waiting
  return (
    <ChunkBoundary
      loading={waiting}
      fallback={(retry) => (
        <ChartShell embedded={embedded}>
          <h3 className={styles.chartTitle}>How far luck could move the plan</h3>
          <p role="status" className={styles.chartHint}>
            This card could not be shown. Reload the page to try again.
          </p>
          <RetryButton retry={retry} className={styles.matrixToggle}>
            Reload
          </RetryButton>
        </ChartShell>
      )}
    >
      <spreadChart.Component {...props} />
    </ChunkBoundary>
  )
}
