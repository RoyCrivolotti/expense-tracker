import type { ReactNode } from 'react'
import { currencyWord, formatCentsCompact, type PurchaseYearBreakdown } from '#src/engine/index.ts'
import { SeriesSwatch } from '#src/ui/charts/LiveLegend.tsx'
import { formatMoneyShort, formatSignedMoneyShort } from '../chartTheme'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import styles from './ScenarioSeriesLegend.module.css'

export interface ScenarioLegendBreakdown {
  /** Scenario id, or 'draft'; two scenarios can share a name. */
  id: string
  label: string
  color: string
  dashed?: boolean
  /** The money its figures are in, where that is the scenario's own and not the chart's ("2027 euros"). */
  money?: string
  /** The month it is bought in ("Oct 2036"), where the chart's years are a calendar's. */
  bought?: string
  breakdown: PurchaseYearBreakdown
}

/**
 * The names of a breakdown's first and last amounts and of what lies between them. In plan years they are a year's start
 * and end. On a calendar the plan's year ends on the day of the purchase, which is seldom the day the chart reads that
 * year on, so they are named by the purchase, and the last cannot be taken for the figure the chart gives.
 */
const PLAN_YEAR = {
  start: 'Start of year',
  growth: 'Return this year',
  end: 'End invested',
  change: 'Step vs prior year',
}
const TO_THE_DAY = {
  start: 'A year earlier',
  growth: 'Return over the year',
  end: 'Left after buying',
  change: 'Change over the year',
}

function BreakdownRows({
  label,
  color,
  dashed,
  money,
  bought,
  breakdown,
  format,
  inFull,
}: ScenarioLegendBreakdown & { format: ReturnType<typeof useMoneyFormat>; inFull: boolean }) {
  const words = bought ? TO_THE_DAY : PLAN_YEAR
  const write = inFull ? formatCentsCompact : formatMoneyShort
  const signed = (cents: number) => formatSignedMoneyShort(cents, format, write)
  const rows: { label: string; value: string; tone?: 'income' | 'expense' | 'neutral' }[] = [
    { label: words.start, value: write(breakdown.startInvestedCents, format) },
    {
      label: words.growth,
      value: signed(breakdown.growthCents),
      tone: breakdown.growthCents >= 0 ? 'income' : 'expense',
    },
    {
      label: 'Contributions',
      value: signed(breakdown.contributionCents),
      tone: breakdown.contributionCents >= 0 ? 'income' : 'expense',
    },
    {
      label: 'Down payment + fees',
      value: signed(-breakdown.totalWithdrawalCents),
      tone: 'expense',
    },
    { label: words.end, value: write(breakdown.endInvestedCents, format) },
    {
      label: words.change,
      value: signed(breakdown.netChangeCents),
      tone: breakdown.netChangeCents >= 0 ? 'income' : 'expense',
    },
  ]

  return (
    <div className={styles.breakdown}>
      <div className={styles.breakdownHeader}>
        <SeriesSwatch color={color} {...(dashed ? { dashed: true } : {})} />
        <p className={styles.breakdownTitle}>
          {[label, bought && `bought ${bought}`, money && `in ${money}`].filter(Boolean).join(', ')}
        </p>
      </div>
      <ul className={styles.breakdownList}>
        {rows.map((row) => (
          <li key={row.label} className={styles.breakdownRow}>
            <span className={styles.breakdownLabel}>{row.label}</span>
            <span className={row.tone ? styles[`tone_${row.tone}`] : styles.breakdownValue}>{row.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function BreakdownExtras({
  breakdowns,
  breakdownInTodaysMoney,
  yearZeroHint,
  format,
  inFull = false,
}: {
  breakdowns: ScenarioLegendBreakdown[]
  breakdownInTodaysMoney: boolean
  yearZeroHint: boolean
  format: ReturnType<typeof useMoneyFormat>
  /** Its amounts in whole euros, for a list whose own figures are. */
  inFull?: boolean
}) {
  return (
    <>
      {breakdowns.length > 0 ? (
        <div className={styles.breakdownStack}>
          {breakdownInTodaysMoney ? (
            <p className={styles.breakdownNote}>
              The purchase breakdown is in the plan's {currencyWord(format)}, not in the Nominal values above.
            </p>
          ) : null}
          {breakdowns.map((entry) => (
            <BreakdownRows key={entry.id} {...entry} format={format} inFull={inFull} />
          ))}
        </div>
      ) : null}
      {yearZeroHint ? (
        <p className={styles.yearZeroHint}>
          House already owned: the down payment is already out of the starting invested balance.
        </p>
      ) : null}
    </>
  )
}

interface BreakdownSlotProps {
  breakdowns: ScenarioLegendBreakdown[]
  yearZeroHint: boolean
  breakdownInTodaysMoney: boolean
  /** Some line buys in a year, so the room for its breakdown is kept whether or not it is showing. */
  reserve: boolean
  /** What is there while no breakdown is: the chart's note. */
  children: ReactNode
}

function slotClass(
  reserve: boolean,
  withNote: boolean,
): string {
  if (!reserve) return styles.slot ?? ''
  return `${styles.slot} ${withNote ? styles.slotReservedNote : styles.slotReserved}`
}

/**
 * A place under the chart that is the chart's note until a purchase year is pointed at, and that
 * year's breakdown while it is. Nothing is covered, and nothing moves when it changes, because the
 * room is kept when a line has a purchase.
 */
export function BreakdownSlot({
  breakdowns,
  yearZeroHint,
  breakdownInTodaysMoney,
  reserve,
  children,
}: BreakdownSlotProps) {
  const format = useMoneyFormat()
  const showing = breakdowns.length > 0 || yearZeroHint
  return (
    <div className={slotClass(reserve, breakdownInTodaysMoney)}>
      {showing ? (
        <BreakdownExtras
          breakdowns={breakdowns}
          breakdownInTodaysMoney={breakdownInTodaysMoney}
          yearZeroHint={yearZeroHint}
          format={format}
        />
      ) : (
        children
      )}
    </div>
  )
}
