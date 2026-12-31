import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { formatCentsCompact } from '#src/engine/index.ts'
import chartStyles from '#src/ui/charts/charts.module.css'
import { KEEPS_READING } from '#src/ui/charts/keepsReading.ts'
import { SeriesSwatch } from '#src/ui/charts/LiveLegend.tsx'
import { Modal } from '#src/ui/components/Modal.tsx'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { ChevronIcon } from '#src/ui/icons.tsx'
import { monthYear } from '../heroAxisText'
import { axisYearName, NO_HIDDEN, type LegendInput } from '../heroLegendState'
import { ownsHomeFrom, purchasesAt } from '../linePurchases'
import type { ChartEnv } from '../netWorthChartTypes'
import { BreakdownExtras } from '../purchaseBreakdown'
import type { Placed } from '../useNetWorthLines'
import { useAllLines } from './useAllLines'
import { yearRows, type YearRow } from './yearRows'
import styles from './YearList.module.css'

/** One step back or on. At an end it stays where it is, so a run of presses does not lose the focus it is made with. */
function StepButton({ to, disabled, onStep }: { to: 'previous' | 'next'; disabled: boolean; onStep: () => void }) {
  return (
    <button
      type="button"
      className={styles.step}
      aria-label={to === 'previous' ? 'Previous year' : 'Next year'}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onStep()
      }}
    >
      <ChevronIcon className={to === 'previous' ? styles.back : undefined} aria-hidden="true" />
    </button>
  )
}

function LineRow({ row }: { row: YearRow }) {
  const format = useMoneyFormat()
  return (
    <li className={row.hidden ? `${styles.line} ${styles.lineHidden}` : styles.line}>
      <span className={styles.mark}>
        <SeriesSwatch color={row.color} dashed={row.dashed} dotted={row.dotted} />
      </span>
      <span className={styles.words}>
        <span className={styles.name} dir="auto">
          {row.name}
        </span>
        {row.note ? <span className={styles.note}> {row.note}</span> : null}
        {row.hidden ? <span className={styles.note}> Hidden on the chart</span> : null}
      </span>{' '}
      <span className={styles.amount}>
        {row.valueCents === null ? (
          <span className={styles.status}>{row.status ?? '-'}</span>
        ) : (
          <span className={styles.figure}>{formatCentsCompact(row.valueCents, format)}</span>
        )}
        {row.ended ? <span className={styles.note}> {row.ended}</span> : null}
      </span>
    </li>
  )
}

/** What a purchase did in the year, for the lines the chart draws, as the list on a wider screen has it but in full. */
function Purchases({
  env,
  input,
  index,
  openName,
}: {
  env: ChartEnv
  input: LegendInput
  index: number
  openName: string
}) {
  const { hiddenIds = NO_HIDDEN, openKey, nominalMode, format } = env
  const { years, calendarOrigin } = input
  const year = years[index] ?? 0
  const drawn = input.lines.filter((line) => !hiddenIds.has(line.scenarioId ?? openKey))
  // The line being edited goes by the name its row has above.
  const named = drawn.map((line) => (line.scenarioId === null ? { ...line, name: openName } : line))
  const breakdowns = purchasesAt(named, year, calendarOrigin && axisYearName(year, calendarOrigin))
  return (
    <BreakdownExtras
      breakdowns={breakdowns}
      breakdownInTodaysMoney={nominalMode}
      yearZeroHint={breakdowns.length === 0 && ownsHomeFrom(drawn, year)}
      format={format}
      inFull
    />
  )
}

/** The month a calendar's years are read in, as in " in Mar 2036", since a home can be bought in the year but after it. */
function readIn(
  year: string,
  calendarOrigin: string | null,
): string {
  return calendarOrigin ? ` in ${monthYear(`${year}-${calendarOrigin.slice(5, 7)}-01`)}` : ''
}

/**
 * Every line of a phone's chart in one year, upright, with its figure in whole euros: what the card over the chart has
 * room for only shortened. The year is the sheet's own, so stepping through the years leaves the one pressed on the chart
 * as it was.
 */
export function YearListSheet({
  env,
  placed,
  index: asked,
  openName,
  money,
  onStep,
  onClose,
}: {
  env: ChartEnv
  placed: Placed
  /** The year listed, as a place on the chart's axis. */
  index: number
  /** What the chips call the line being edited. */
  openName: string
  money: string
  onStep: (index: number) => void
  onClose: () => void
}) {
  const { input, fromToday } = useAllLines(env, placed)
  const last = input.years.length - 1
  const index = Math.min(asked, last)
  const { hiddenIds = NO_HIDDEN } = env
  const since = env.fromToday?.since
  const rows = useMemo(
    () => yearRows(input, index, fromToday, openName, hiddenIds, since),
    [input, index, fromToday, openName, hiddenIds, since],
  )
  const year = axisYearName(input.years[index] ?? index, input.calendarOrigin)
  return createPortal(
    <div {...KEEPS_READING}>
      <Modal
        title={year}
        steady
        keepsTitle
        holdsReload={false}
        onClose={onClose}
        headerExtra={
          <div className={styles.steps}>
            <StepButton to="previous" disabled={index === 0} onStep={() => onStep(index - 1)} />
            <StepButton to="next" disabled={index === last} onStep={() => onStep(index + 1)} />
          </div>
        }
      >
        <p className={chartStyles.srOnly} role="status">
          {year}
        </p>
        <p className={styles.money}>{`Invested portfolio${readIn(year, input.calendarOrigin)}, ${money}`}</p>
        <ul className={styles.lines} data-year-list="">
          {rows.map((row) => (
            <LineRow key={row.key} row={row} />
          ))}
        </ul>
        <Purchases env={env} input={input} index={index} openName={openName} />
      </Modal>
    </div>,
    document.body,
  )
}
