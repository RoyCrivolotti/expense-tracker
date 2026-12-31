import { Fragment } from 'react'
import type { AnalyticsPeriod, CompareMode, MoneyFormat, OverviewKpis, OverviewTotals } from '#src/engine/index.ts'
import { formatCentsCompact, formatPercent } from '#src/engine/index.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { FigureText } from '#src/ui/components/Money.tsx'
import { type Change, changeOf, changeSize, isGood } from '../shared/change'
import { Sparkline } from '../shared/Sparkline'
import styles from './overview.module.css'

interface RowSpec {
  key: string
  label: string
  upGood: boolean
  kind: 'money' | 'rate'
  /** Null when the number does not exist (a rate without income), never 0 for it. */
  pick: (t: OverviewTotals) => number | null
}

const ROWS: RowSpec[] = [
  { key: 'income', label: 'Income', upGood: true, kind: 'money', pick: (t) => t.incomeCents },
  { key: 'saved', label: 'Net saved', upGood: true, kind: 'money', pick: (t) => t.savedCents },
  { key: 'rate', label: 'Savings rate', upGood: true, kind: 'rate', pick: (t) => t.rate },
  { key: 'invested', label: 'Invested', upGood: true, kind: 'money', pick: (t) => t.investedCents },
]

/**
 * The comparison, worded for each shape of the lead sentence, so each reads as a sentence
 * whichever comparison is chosen.
 */
interface Comparison {
  /** After "than" or "with": "54% less than last month". */
  than: string
  /** Nothing spent against a figure: "Nothing spent, against 461 € last month." */
  against: (figure: React.ReactNode) => React.ReactNode
  /** Nothing spent against nothing: "Nothing spent, the same as last month." */
  same: string
}

const COMPARISONS: Record<CompareMode | Exclude<AnalyticsPeriod, 'month'>, Comparison> = {
  prevMonth: {
    than: 'last month',
    against: (f) => <>{f} last month</>,
    same: 'the same as last month',
  },
  avg3: {
    than: 'your 3-month average',
    against: (f) => <>your 3-month average of {f}</>,
    same: 'the same as your 3-month average',
  },
  prevYear: {
    than: 'the same month last year',
    against: (f) => <>{f} in the same month last year</>,
    same: 'as in the same month last year',
  },
  ytd: {
    than: 'the same months last year',
    against: (f) => <>{f} in the same months last year</>,
    same: 'as in the same months last year',
  },
  last12: {
    than: 'the year before',
    against: (f) => <>{f} in the year before</>,
    same: 'the same as the year before',
  },
}

function toneClass(good: boolean | null): string {
  if (good === null) return styles.figureChangeFlat!
  return good ? styles.figureChangeGood! : styles.figureChangeBad!
}

/**
 * Spent, with one sentence on how it compares: the change in words and the figure it is set
 * against, from the same reading the chips use.
 */
function Lead({ kpis, comparison }: { kpis: OverviewKpis; comparison: Comparison }) {
  const format = useMoneyFormat()
  const value = kpis.current.spendCents
  const baseline = kpis.baseline?.spendCents ?? null
  const change = changeOf(value, baseline)
  const figure = baseline === null ? null : <FigureText text={formatCentsCompact(baseline, format)} />
  return (
    <div className={styles.lead}>
      <span className={styles.leadLabel}>Spent</span>
      <FigureText text={formatCentsCompact(value, format)} className={styles.leadValue} />
      <p className={styles.leadSentence}>{leadSentence(change, value, comparison, figure, format)}</p>
    </div>
  )
}

function leadSentence(
  change: Change,
  value: number,
  c: Comparison,
  figure: React.ReactNode,
  format: MoneyFormat,
): React.ReactNode {
  switch (change.kind) {
    case 'none':
      return `No comparison with ${c.than}.`
    case 'flat':
      // Flat with nothing spent can only be nothing against nothing.
      if (value === 0) return `Nothing spent, ${c.same}.`
      return (
        <>
          No real change from {c.than} ({figure}).
        </>
      )
    case 'new':
      // Against nothing there is no percentage, only a direction.
      return (
        <>
          {value > 0 ? 'More' : 'Less'} than {c.than} ({figure}).
        </>
      )
    default:
      if (value === 0) {
        return (
          <>
            <strong className={toneClass(isGood(change, false))}>Nothing spent</strong>, against {c.against(figure)}.
          </>
        )
      }
      return (
        <>
          <strong className={toneClass(isGood(change, false))}>
            {changeSize(change, format)} {change.kind === 'up' ? 'more' : 'less'}
          </strong>{' '}
          than {c.than} ({figure}).
        </>
      )
  }
}

/** The small line under a figure: how it moved, and the figure it moved from, as two pieces a line can break between. */
function changeLine(
  change: Change,
  baselineText: string | null,
  format: MoneyFormat,
  none: string,
): string[] {
  switch (change.kind) {
    case 'none':
      return [none]
    case 'new':
      return ['new']
    case 'flat':
      return ['flat', `vs ${baselineText}`]
    default:
      return [`${change.kind} ${changeSize(change, format)}`, `vs ${baselineText}`]
  }
}

/**
 * Why a row says nothing of how it moved. Only the savings rate can lack a figure on one side while there is a period to
 * compare with, for want of income: "no comparison" would then deny the one the filter row names.
 */
function whyNone(
  value: number | null,
  kpis: OverviewKpis,
): string {
  if (!kpis.baseline) return 'no comparison'
  return value === null ? 'no income' : 'no earlier income'
}

function Row({ spec, kpis }: { spec: RowSpec; kpis: OverviewKpis }) {
  const format = useMoneyFormat()
  const value = spec.pick(kpis.current)
  const baseline = value === null || !kpis.baseline ? null : spec.pick(kpis.baseline)
  const show = (v: number) => (spec.kind === 'rate' ? formatPercent(v) : formatCentsCompact(v, format))
  const display = value === null ? '—' : show(value)
  const change = changeOf(value ?? 0, baseline, spec.kind)
  return (
    <li className={styles.figureRow}>
      <span className={styles.figureName}>{spec.label}</span>
      <Sparkline
        values={kpis.series.flatMap((s) => {
          const v = spec.pick(s.totals)
          return v === null ? [] : [v]
        })}
        label={`${spec.label} over the last ${kpis.series.length} months`}
      />
      <span className={styles.figureAmount}>
        {spec.kind === 'money' ? <FigureText text={display} /> : display}
        <span className={`${styles.figureChange} ${toneClass(isGood(change, spec.upGood))}`}>
          {changeLine(change, baseline === null ? null : show(baseline), format, whyNone(value, kpis)).map(
            (piece, i) => (
              <Fragment key={piece}>
                {i > 0 && ' '}
                <span>{piece}</span>
              </Fragment>
            ),
          )}
        </span>
      </span>
    </li>
  )
}

/**
 * The period's figures: what was spent leads, with a sentence on how it compares, and income,
 * net saved, the savings rate and investing follow as a list, each with its 12-month line and
 * its change.
 */
export function HeadlineFigures({
  kpis,
  period,
  compare,
}: {
  kpis: OverviewKpis
  period: AnalyticsPeriod
  compare: CompareMode
}) {
  const comparison = COMPARISONS[period === 'month' ? compare : period]
  return (
    <div className={styles.figures}>
      <Lead kpis={kpis} comparison={comparison} />
      <ul className={styles.figureList}>
        {ROWS.map((spec) => (
          <Row key={spec.key} spec={spec} kpis={kpis} />
        ))}
      </ul>
    </div>
  )
}
