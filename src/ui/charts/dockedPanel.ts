import type { CSSProperties } from 'react'
import styles from './charts.module.css'
import type { TooltipPlacement } from './useTooltipSide'

interface DockedState {
  side: 'above' | 'below'
  keepAbove: boolean
  capped: boolean
  solid: boolean | undefined
  heldBack: boolean
}

export function dockedClass({ side, keepAbove, capped, solid, heldBack }: DockedState): string {
  return [
    styles.tooltipDocked,
    side === 'above' ? styles.tooltipAbove : styles.tooltipBelow,
    keepAbove && styles.tooltipOverHeader,
    capped && styles.tooltipScrollable,
    solid && styles.tooltipSolid,
    heldBack && styles.tooltipHeldBack,
  ]
    .filter(Boolean)
    .join(' ')
}

/** The cap on a docked panel's height, and how far under the chart it starts, where it goes past something. */
export function dockedStyle(
  maxHeight: number | null,
  past: number,
): CSSProperties {
  return {
    ...(maxHeight === null ? {} : { maxHeight }),
    ...(past > 0 ? { '--dock-past': `${past}px` } : {}),
  }
}

/**
 * How far below the chart what the panel must go under reaches. In whole pixels, so a fraction that comes and goes as the
 * page scrolls is not a change.
 */
export function reachUnder(
  chart: { bottom: number },
  under: HTMLElement | null | undefined,
): number {
  return under ? Math.max(0, Math.round(under.getBoundingClientRect().bottom - chart.bottom)) : 0
}

export function samePlacement(
  a: TooltipPlacement,
  b: TooltipPlacement,
): boolean {
  return a.side === b.side && a.maxHeight === b.maxHeight && a.past === b.past
}
