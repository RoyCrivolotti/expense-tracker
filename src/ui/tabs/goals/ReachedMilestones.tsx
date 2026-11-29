import type { GoalScenario, Milestone, WealthCheckin } from '#src/types.ts'
import {
  formatCents,
  formatCentsCompact,
  milestoneCrossingDate,
  milestoneLabelWithAmount,
  milestoneStanding,
  shortMonthFullYearLabel,
  type MilestoneStanding,
  type MoneyFormat,
  type PlanFromToday,
} from '#src/engine/index.ts'
import { Card } from '#src/ui/components/primitives.tsx'
import { useAssumedInflation } from '#src/ui/hooks/assumedInflationContext.ts'
import { useMoneyFormat } from '#src/ui/hooks/moneyFormatContext.ts'
import { formatCheckinDate } from './checkinDate'
import { planMoneyLabel } from './planMoneyLabel'
import styles from './goals.module.css'

interface Props {
  milestones: Milestone[]
  /** amountCents -> date first observed at or above, from check-in history. */
  reached: Map<number, string>
  /** The plan the unreached ones are dated against; null shows only the reached ones. */
  plan?: GoalScenario | null
  /** The newest check-in: the evidence an unreached milestone is judged overdue by. */
  latestCheckin?: WealthCheckin | null
  /** The plan restarted from that check-in, which dates an unreached milestone from where you are. */
  fromToday?: PlanFromToday | null | undefined
}

/**
 * Where the plan crosses the milestone counted from the latest check-in. The plan's own
 * date says whether the plan was right; this says when to expect it now, which is the
 * question once you are ahead or behind.
 */
function fromTodayDate(
  milestone: Milestone,
  standing: MilestoneStanding,
  fromToday: PlanFromToday | null | undefined,
  inflationRate: number,
): string | null | undefined {
  if (!fromToday || standing.kind === 'reached' || standing.kind === 'unknown') return undefined
  return milestoneCrossingDate(fromToday.scenario, milestone.amountCents, inflationRate)
}

function fromTodayText(date: string | null | undefined): string {
  if (date === undefined) return ''
  return date ? `; from today, ${formatCheckinDate(date)}` : '; from today, not within the horizon'
}

/**
 * A milestone the plan reaches before its target is only on track while the check-ins agree: once the
 * plan restarted from the latest one reaches it after the target (or not at all), the plan's own date
 * is no longer what to expect, and a green chip beside a "Behind plan" page would say the opposite.
 */
function slipsPastTarget(
  standing: MilestoneStanding,
  date: string | null | undefined,
): standing is Extract<MilestoneStanding, { kind: 'on-track' }> {
  return standing.kind === 'on-track' && date !== undefined && (date === null || date > standing.target)
}

/**
 * What the plan adds about a milestone it gets to: what the amount is worth in the euros of the plan
 * start on that day (the 500.000 on the account is less by then), and when a house payment or event
 * takes the plan back under it.
 */
function outlookText(
  standing: MilestoneStanding,
  moneyLabel: string,
  format: MoneyFormat,
): string {
  if (!('worthCents' in standing)) return ''
  const worth = ` (worth about ${formatCentsCompact(standing.worthCents, format)} in ${moneyLabel})`
  const dips = standing.dipsOn
    ? `; the plan falls back below it in ${shortMonthFullYearLabel(standing.dipsOn.slice(0, 7))}`
    : ''
  return worth + dips
}

/** Words for where a milestone stands, and a mark for the chip. */
function describe(standing: MilestoneStanding): { mark: string; text: string; tone: 'good' | 'bad' | 'muted' } | null {
  switch (standing.kind) {
    case 'reached':
      return { mark: '✓', text: `by ${formatCheckinDate(standing.on)}`, tone: 'good' }
    case 'on-track':
      return {
        mark: '→',
        text: `on track: ${formatCheckinDate(standing.expected)}, target ${formatCheckinDate(standing.target)}`,
        tone: 'good',
      }
    case 'late':
      return {
        mark: '→',
        text: `${standing.monthsLate} month${standing.monthsLate === 1 ? '' : 's'} late: ${formatCheckinDate(standing.expected)}, target ${formatCheckinDate(standing.target)}`,
        tone: 'bad',
      }
    case 'expected':
      return { mark: '→', text: `expected ${formatCheckinDate(standing.expected)}`, tone: 'muted' }
    case 'overdue':
      return {
        mark: '!',
        text: `not reached yet; the plan had it by ${formatCheckinDate(standing.expected)}${
          standing.target ? `, target ${formatCheckinDate(standing.target)}` : ''
        }`,
        tone: 'bad',
      }
    case 'beyond-horizon':
      return {
        mark: '→',
        text: standing.target
          ? `not within the horizon, target ${formatCheckinDate(standing.target)}`
          : 'not within the horizon',
        tone: standing.target ? 'bad' : 'muted',
      }
    case 'unknown':
      return null
  }
}

/**
 * Every milestone with where it stands: reached by a check-in, or dated by the plan and set
 * against its target. Without a datable plan only the reached ones are worth a line.
 */
export function ReachedMilestones({ milestones, reached, plan = null, latestCheckin = null, fromToday = null }: Props) {
  const format = useMoneyFormat()
  const inflationRate = useAssumedInflation()
  const asOf = latestCheckin?.checkinDate ?? null
  const rows = milestones
    .map((m) => {
      const standing = milestoneStanding(m, plan, reached.get(m.amountCents), inflationRate, asOf)
      const date = fromTodayDate(m, standing, fromToday, inflationRate)
      const outlook = outlookText(standing, planMoneyLabel(plan?.planStartDate, format), format)
      if (slipsPastTarget(standing, date)) {
        const from = date ? formatCheckinDate(date) : 'not within the horizon'
        const text = `behind: from today, ${from}, after the target ${formatCheckinDate(standing.target)}; the plan has ${formatCheckinDate(standing.expected)}${outlook}`
        return { m, standing: { mark: '→', text, tone: 'bad' as const } }
      }
      const described = describe(standing)
      return { m, standing: described ? { ...described, text: described.text + outlook + fromTodayText(date) } : null }
    })
    .filter((r): r is { m: Milestone; standing: NonNullable<ReturnType<typeof describe>> } => r.standing !== null)
  if (rows.length === 0) return null
  const allReached = rows.every((r) => r.standing.mark === '✓')

  return (
    <Card>
      <h3 className={styles.chartTitle}>{allReached ? 'Milestones reached' : 'Milestones'}</h3>
      <ul className={styles.reachedChips}>
        {rows.map(({ m, standing }) => (
          <li key={m.amountCents} className={`${styles.reachedChip} ${toneClass(standing.tone)}`}>
            <span aria-hidden="true">{standing.mark}</span>
            <span>{milestoneLabelWithAmount(m, (c) => formatCents(c, format))}</span>
            <span className={styles.reachedChipDate}>{standing.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function toneClass(tone: 'good' | 'bad' | 'muted'): string {
  if (tone === 'good') return ''
  return (tone === 'bad' ? styles.milestoneChipLate : styles.milestoneChipMuted) ?? ''
}
