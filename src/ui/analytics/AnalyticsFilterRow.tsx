import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { AnalyticsBasis, AnalyticsPeriod, CompareMode } from '#src/engine/index.ts'
import { ChevronIcon } from '../icons'
import type { AnalyticsFilters } from './useAnalyticsFilters'
import styles from './analyticsShell.module.css'

interface ChipOption<T extends string> {
  value: T
  label: string
}

const BASIS_OPTIONS: ChipOption<AnalyticsBasis>[] = [
  { value: 'committed', label: 'Committed' },
  { value: 'paid', label: 'Paid only' },
]

const PERIOD_OPTIONS: ChipOption<AnalyticsPeriod>[] = [
  { value: 'month', label: 'Month' },
  { value: 'ytd', label: 'Year to date' },
  { value: 'last12', label: '12 months' },
]

const COMPARE_OPTIONS: ChipOption<CompareMode>[] = [
  { value: 'prevMonth', label: 'vs last month' },
  { value: 'avg3', label: 'vs 3-mo avg' },
  { value: 'prevYear', label: 'vs last year' },
]

/** A window period has no choice of comparison: it is always the same months a year earlier. */
const WINDOW_COMPARE: Record<Exclude<AnalyticsPeriod, 'month'>, string> = {
  ytd: 'vs last year',
  last12: 'vs the year before',
}

/** What the comparison says when there is nothing to compare with, in the words the figures use (HeadlineFigures). */
const NO_COMPARISON = 'no comparison'

/**
 * One choice as a chip that reads its current value. The native select laid over it is the
 * control, so the keyboard, a screen reader and the phone's own picker all work as they do
 * for any select, while the chip keeps its own size: the app sets every select on a phone to
 * 16px so iOS does not zoom, and only the invisible one is that size here. `reads` replaces the chip's words where the
 * choice in force comes to nothing; the picker still names every choice, and a screen reader hears both.
 */
function ChipSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  reads,
}: {
  label: string
  options: ChipOption<T>[]
  value: T
  onChange: (next: T) => void
  reads?: string | undefined
}) {
  const wordsId = useId()
  const chip = useRef<HTMLSpanElement>(null)
  const chosen = useRef(false)
  // A new choice can make the chip wider, and the last chip then ends under the strip's fade: the strip is scrolled to
  // show all of it, after a choice and not on the first draw. One frame later, not now: the strip measures itself in
  // this same redraw and only then turns on its fade, with the scroll padding that keeps a chip clear of it, so a
  // scroll now would line the chip up with the very edge and leave its end under the fade.
  useLayoutEffect(() => {
    if (!chosen.current) return
    chosen.current = false
    const frame = requestAnimationFrame(() => chip.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [value])
  return (
    <span ref={chip} className={styles.chip}>
      <span id={wordsId} aria-hidden="true">
        {reads ?? options.find((o) => o.value === value)?.label}
      </span>
      <ChevronIcon className={styles.chipChevron} aria-hidden="true" />
      <select
        className={styles.chipSelect}
        aria-label={label}
        aria-describedby={reads ? wordsId : undefined}
        value={value}
        onChange={(e) => {
          chosen.current = true
          onChange(e.target.value as T)
        }}
        // Browsers bring a focused control into view only when none of it shows, and a chip
        // half under the strip's fade shows a little, so the strip is scrolled here.
        onFocus={(e) => e.currentTarget.parentElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  )
}

/**
 * Whether a strip has more to show on either side. Measured again after every render, since a
 * chip's width follows its choice, as the strip scrolls, and whenever the strip or a chip changes
 * size (a phone turned, the text made larger).
 */
function useMoreEitherSide(ref: RefObject<HTMLElement | null>): { before: boolean; after: boolean } {
  const [before, setBefore] = useState(false)
  const [after, setAfter] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      setBefore(el.scrollLeft > 1)
      setAfter(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    for (const chip of el.children) observer.observe(chip)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', measure)
    }
  })
  return { before, after }
}

/**
 * Period, comparison and basis for Overview as one line of chips, which scrolls where it is wider
 * than the screen (a narrow phone, large text), with a fade on each side that has more. Spending shows only the
 * basis, and Cash, paid-basis by nature, shows none of it. Paid only is said in words because
 * it is the one choice that makes these figures differ from budgets and the Dashboard. `noComparison` says that the
 * figures have nothing to be compared with, and then the comparison says so too.
 */
export function AnalyticsFilterRow({
  filters,
  withPeriod = false,
  noComparison = false,
}: {
  filters: AnalyticsFilters
  withPeriod?: boolean
  noComparison?: boolean
}) {
  const strip = useRef<HTMLDivElement>(null)
  const more = useMoreEitherSide(strip)
  return (
    <div className={styles.filterRow}>
      <div
        ref={strip}
        className={styles.chipStrip}
        data-more-before={more.before || undefined}
        data-more-after={more.after || undefined}
      >
        {withPeriod && (
          <ChipSelect label="Period" options={PERIOD_OPTIONS} value={filters.period} onChange={filters.setPeriod} />
        )}
        {withPeriod &&
          (filters.period === 'month' ? (
            <ChipSelect
              label="Compare against"
              options={COMPARE_OPTIONS}
              value={filters.compare}
              onChange={filters.setCompare}
              reads={noComparison ? NO_COMPARISON : undefined}
            />
          ) : (
            <span className={`${styles.chip} ${styles.chipFixed}`}>
              {noComparison ? NO_COMPARISON : WINDOW_COMPARE[filters.period]}
            </span>
          ))}
        <ChipSelect label="Spending basis" options={BASIS_OPTIONS} value={filters.basis} onChange={filters.setBasis} />
      </div>
      {filters.basis === 'paid' && <p className={styles.basisHint}>Only paid charges count, matching cash.</p>}
    </div>
  )
}
