/** Below this a money change reads as flat; rates use half a point. */
const FLAT_MONEY_PCT = 0.8
const FLAT_RATE_PTS = 0.5

/**
 * How a figure moved against its baseline, the one reading behind every way Analytics says it: a
 * chip, a sentence or a line under a figure.
 */
export type Change = { kind: 'none' } | { kind: 'flat' } | { kind: 'new' } | { kind: 'up' | 'down'; size: string }

/**
 * @param value Current value: cents, or a 0 to 1 rate with kind 'rate'.
 * @param baseline Comparison value, or null when history does not reach.
 */
export function changeOf(
  value: number,
  baseline: number | null,
  kind: 'money' | 'rate' = 'money',
): Change {
  if (baseline === null) return { kind: 'none' }
  if (kind === 'rate') {
    const pts = (value - baseline) * 100
    if (Math.abs(pts) < FLAT_RATE_PTS) return { kind: 'flat' }
    return { kind: pts > 0 ? 'up' : 'down', size: `${Math.abs(pts).toFixed(0)} pts` }
  }
  if (baseline === 0) return value === 0 ? { kind: 'flat' } : { kind: 'new' }
  const pct = ((value - baseline) / Math.abs(baseline)) * 100
  if (Math.abs(pct) < FLAT_MONEY_PCT) return { kind: 'flat' }
  return { kind: pct > 0 ? 'up' : 'down', size: `${Math.abs(pct).toFixed(0)}%` }
}

/** Whether a move is the good direction, for its colour; null when there is no direction. */
export function isGood(
  change: Change,
  upGood: boolean,
): boolean | null {
  if (change.kind !== 'up' && change.kind !== 'down') return null
  return (change.kind === 'up') === upGood
}
