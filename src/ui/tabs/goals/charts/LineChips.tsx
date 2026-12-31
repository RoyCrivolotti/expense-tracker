import { useId } from 'react'
import { formatCentsCompact } from '#src/engine/index.ts'
import { SeriesSwatch } from '#src/ui/charts/LiveLegend.tsx'
import { EyeIcon } from '#src/ui/components/EyeIcon.tsx'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import type { LineChip } from './chipRows'
import styles from './LineChips.module.css'

/** The figure in whole euros, as a wide screen's chips have it, with the line's own end where it is for that. */
function ChipFigure({ chip }: { chip: LineChip }) {
  const format = useMoneyFormat()
  if (chip.hidden || chip.valueCents === null) return <span className={styles.hiddenWord}>Hidden</span>
  return (
    <span className={styles.figureLine}>
      <span className={styles.figure}>{formatCentsCompact(chip.valueCents, format)}</span>
      {chip.ownEnd ? <span className={styles.ownEnd}> ({chip.ownEnd})</span> : null}
    </span>
  )
}

/**
 * The lines of a phone's chart, named above it with their figures in one shared year: what is on the chart can be read
 * without pressing it. Each is a switch for its line, the same one as its eye in the Scenarios list. They stay as they
 * are while the chart is pressed; the card, and the list or a phone's sheet, read the year pressed.
 *
 * Two to a row, not one row that scrolls sideways: a row shows two or three of seven names and hides the rest behind a
 * swipe, which is what the chips are here to end.
 */
export function LineChips({
  chips,
  caption,
  onToggle,
}: {
  chips: LineChip[]
  caption: string
  onToggle: ((lineKey: number) => void) | undefined
}) {
  const captionId = useId()
  if (chips.length === 0) return null
  return (
    <div className={styles.wrap}>
      <p id={captionId} className={styles.caption}>
        {caption}
      </p>
      <ul className={styles.grid} aria-labelledby={captionId} data-line-chips="">
        {chips.map((chip) => (
          <li key={chip.key} className={styles.item}>
            <button
              type="button"
              role="switch"
              aria-checked={!chip.hidden}
              className={`${styles.chip} ${chip.hidden ? styles.chipHidden : styles.chipShown}`}
              onClick={() => onToggle?.(chip.key)}
            >
              <span className={styles.key} aria-hidden>
                {chip.hidden ? (
                  <EyeIcon off size={14} />
                ) : (
                  <SeriesSwatch color={chip.color} dashed={chip.dashed} dotted={chip.dotted} />
                )}
              </span>
              <span className={styles.words}>
                <span className={styles.name} dir="auto">
                  {chip.name}
                </span>{' '}
                <ChipFigure chip={chip} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
