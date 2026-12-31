import type { GoalScenario } from '#src/types.ts'
import type { NewGoalScenario } from '#src/data/dataSource.ts'
import {
  EU_MONEY_FORMAT,
  fiYearsExact,
  formatCents,
  nextContributionStep,
  plannedMonthlyAt,
  projectNetWorth,
  scenarioToParams,
  shortMonthYearLabel,
  yearsToFi,
  type MoneyFormat,
  type PlanFromToday,
} from '#src/engine/index.ts'
import { formatMoneyShort } from './chartTheme'
import { fiAround } from './fiAround'
import { planMoneyLabel } from './planMoneyLabel'

type ScenarioLike = GoalScenario | NewGoalScenario

export interface ScenarioHeadline {
  primary: string
  secondary: string
}

function shortName(name: string): string {
  const colon = name.indexOf(':')
  return colon >= 0 ? name.slice(0, colon).trim() : name
}

/** A sentence on FI counted from the latest check-in, which is the one that moves as check-ins land. */
function fiFromCheckin(
  fromToday: PlanFromToday,
  inflationRate: number,
  planReachesFi: boolean,
): string {
  const params = scenarioToParams(fromToday.scenario, inflationRate)
  const years = yearsToFi(params, fromToday.scenario.annualSpendCents, fromToday.scenario.safeWithdrawalRate)
  // The plan's sentence says FI when it reaches it; when it does not, this one has to say it.
  const reaches = planReachesFi ? '' : 'it reaches FI '
  if (years === null) return `From your latest check-in, ${planReachesFi ? '' : 'FI is '}not within the horizon.`
  if (years === 0) return `At your latest check-in you are already ${planReachesFi ? 'there' : 'at FI'}.`
  const month = fiAround(
    fromToday.scenario.planStartDate,
    fiYearsExact(params, fromToday.scenario.annualSpendCents, fromToday.scenario.safeWithdrawalRate),
  )
  // Said as a month, as the plan's is beside it, since the two counts of years start on different days.
  return `From your latest check-in, ${reaches}${month ?? `in ${years} year${years === 1 ? '' : 's'}`}.`
}

/**
 * What the plan invests each month, for a plan that can change it: read on `today`, and set the
 * pace kept against what the plan averages over the months it was kept in.
 */
export interface HeadlinePace {
  today: string
  plannedAverageCents: number
}

/** An amount that stays on one line with its currency, since the sentence wraps wherever the card ends. */
const amount = (
  cents: number,
  format: MoneyFormat,
): string => formatCents(cents, format).replace(/ /g, '\u00a0')

/** "The plan is 1.000,00 € a month", read on the date given, with the next change after it when there is one. */
function planPhrase(
  scenario: ScenarioLike,
  pace: HeadlinePace | null,
  format: MoneyFormat,
): string {
  if (!pace) return `The plan is ${amount(scenario.monthlyContributionCents, format)} a month`
  const next = nextContributionStep(scenario, pace.today)
  const coming = next ? ` (${amount(next.monthlyCents, format)} from ${shortMonthYearLabel(next.from)})` : ''
  return `The plan is ${amount(plannedMonthlyAt(scenario, pace.today), format)} a month${coming}`
}

/** The pace actually kept, when it is not what the plan averaged over those months; else null. */
function actualPhrase(
  scenario: ScenarioLike,
  actualCents: number | undefined,
  pace: HeadlinePace | null,
  format: MoneyFormat,
): string | null {
  if (actualCents == null) return null
  const planned = pace?.plannedAverageCents ?? scenario.monthlyContributionCents
  return actualCents === planned ? null : `you have invested ${amount(actualCents, format)} a month on average`
}

/** What the plan puts in each month and, when it differs, what was put in. */
function paceSentence(
  scenario: ScenarioLike,
  actualCents: number | undefined,
  pace: HeadlinePace | null,
  format: MoneyFormat,
): string {
  const actual = actualPhrase(scenario, actualCents, pace, format)
  return `${planPhrase(scenario, pace, format)}${actual ? `, and ${actual}` : ''}.`
}

/**
 * One- or two-line dashboard summary from a scenario's projection assumptions.
 * `actualMonthlyInvestingCents` is the pace actually kept (investment transactions
 * per month since the plan began), shown when it differs from what the plan assumes. Given a
 * `pace`, "plan" is the monthly amount in force today, with the next change after it when there is
 * one, and the comparison is with the plan's average over the same months.
 */
export function scenarioHeadline(
  scenario: ScenarioLike,
  inflationRate: number,
  actualMonthlyInvestingCents?: number,
  format: MoneyFormat = EU_MONEY_FORMAT,
  fromToday: PlanFromToday | null = null,
  pace: HeadlinePace | null = null,
): ScenarioHeadline {
  const params = scenarioToParams('id' in scenario ? scenario : { ...scenario, id: 0 }, inflationRate)
  const series = projectNetWorth(params)
  const end = series[series.length - 1]
  const fiYear = yearsToFi(params, scenario.annualSpendCents, scenario.safeWithdrawalRate)

  // With a restart from a check-in beside it, the plan's FI is a month too, so that the two can be compared.
  const planMonth = fromToday
    ? fiAround(scenario.planStartDate, fiYearsExact(params, scenario.annualSpendCents, scenario.safeWithdrawalRate))
    : null
  const name = shortName(scenario.name)
  const plan = fiYear != null ? `${name} reaches FI ${planMonth ?? `in year ${fiYear}`}` : name
  const primary = fromToday ? `${plan}. ${fiFromCheckin(fromToday, inflationRate, fiYear != null)}` : plan

  const years = `${scenario.horizonYears} year${scenario.horizonYears === 1 ? '' : 's'}`
  const secondary = `${formatMoneyShort(end?.netWorthCents ?? 0, format)} net worth after ${years}, in ${planMoneyLabel(scenario.planStartDate, format)}. ${paceSentence(scenario, actualMonthlyInvestingCents, pace, format)}`

  return { primary, secondary }
}
