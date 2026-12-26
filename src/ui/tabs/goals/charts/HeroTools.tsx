import type { ReactNode } from 'react'
import { HeroWindowPicker } from './HeroWindowPicker'
import { OpenChartButton } from './heroSheet/OpenChartButton'
import type { HeroWindowKey, heroWindowsFor } from './heroWindow'
import styles from '../goals.module.css'

/** The hero's window buttons, with the display switch or the full-screen button beside them. */
export function HeroTools({
  aside,
  windows,
  value,
  onChange,
  onOpenSheet,
}: {
  aside: ReactNode
  windows: ReturnType<typeof heroWindowsFor>
  value: HeroWindowKey
  onChange: (next: HeroWindowKey) => void
  onOpenSheet: (() => void) | undefined
}) {
  const picker = <HeroWindowPicker windows={windows} value={value} onChange={onChange} />
  if (!aside && !onOpenSheet) return picker
  return (
    <div className={onOpenSheet ? styles.chartToolsSpread : styles.chartTools}>
      {aside}
      {picker}
      {onOpenSheet ? <OpenChartButton onOpen={onOpenSheet} /> : null}
    </div>
  )
}
