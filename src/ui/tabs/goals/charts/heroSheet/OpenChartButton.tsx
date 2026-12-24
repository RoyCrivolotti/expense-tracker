import { ExpandIcon } from '#src/ui/icons.tsx'
import styles from './HeroChartSheet.module.css'

/** The button that opens the hero chart full screen, at the end of the window buttons' row. */
export function OpenChartButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className={styles.open}
      aria-label="Open the chart full screen"
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <ExpandIcon aria-hidden="true" />
    </button>
  )
}
