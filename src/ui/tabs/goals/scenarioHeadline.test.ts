import { describe, expect, it } from 'vitest'
import type { GoalScenario } from '#src/types.ts'
import { scenarioHeadline } from './scenarioHeadline'
import { DEFAULT_INFLATION_RATE, planFromToday, planValueAtDate, realToNominal } from '#src/engine/index.ts'

const base: GoalScenario = {
  id: 1,
  name: 'Rent & invest: baseline',
  color: '#2563eb',
  sortOrder: 0,
  startInvestedCents: 500_000_00,
  monthlyContributionCents: 100_000,
  expectedRealReturn: 0.06,
  horizonYears: 30,
  housePriceCents: 0,
  downPaymentFraction: 0.2,
  housePurchaseYear: null,
  transactionCostsCents: 0,
  mortgageTermYears: 30,
  mortgageRateAnnual: 0.04,
  houseAppreciationRate: 0.02,
  rentMonthlyCents: 150_000,
  annualSpendCents: 50_000_00,
  safeWithdrawalRate: 0.04,
  planStartDate: null,
  lifeEvents: [],
  contributionSchedule: [],
  homeCarryRate: 0.015,
  retirementYears: 30,
  isActive: false,
}

/** The card's second line with ordinary spaces: its amounts are held together with ones that do not break. */
const secondLine = (...args: Parameters<typeof scenarioHeadline>): string =>
  scenarioHeadline(...args).secondary.replace(/\u00a0/g, ' ')

describe('scenarioHeadline', () => {
  it('keeps each monthly amount on one line with its currency', () => {
    expect(scenarioHeadline(base, DEFAULT_INFLATION_RATE, 72_000).secondary).toContain(
      'The plan is 1.000,00\u00a0€ a month, and you have invested 720,00\u00a0€ a month on average.',
    )
  })

  it("says which euros the net worth at the end is in: the plan's, named by the year it starts", () => {
    expect(secondLine({ ...base, planStartDate: '2026-01-01' }, DEFAULT_INFLATION_RATE)).toContain(
      ' net worth after 30 years, in 2026 euros.',
    )
    expect(secondLine(base, DEFAULT_INFLATION_RATE)).toContain(" net worth after 30 years, in today's euros.")
  })

  it('rounds the net worth at the end, a projection decades out, and leaves what is invested a month in full', () => {
    const line = secondLine({ ...base, monthlyContributionCents: 40_050 }, DEFAULT_INFLATION_RATE)
    expect(line).toMatch(/^\d+,\d\dM € net worth after 30 years,/)
    expect(line).toContain('The plan is 400,50 € a month.')
    const small = secondLine(
      { ...base, startInvestedCents: 12_345_67, monthlyContributionCents: 0, expectedRealReturn: 0, horizonYears: 1 },
      DEFAULT_INFLATION_RATE,
    )
    expect(small).toMatch(/^12k € net worth after 1 year,/)
  })

  it('includes short name and FI year in primary line', () => {
    const { primary } = scenarioHeadline(base, DEFAULT_INFLATION_RATE)
    expect(primary).toMatch(/^Rent & invest reaches FI in year \d+$/)
  })

  it('adds the FI month counted from today when the plan is restarted from a check-in', () => {
    const plan = { ...base, planStartDate: '2024-01-01', isActive: true }
    const fromToday = planFromToday(plan, { investedCents: 900_000_00, date: '2026-01-01' }, 0.02)
    const { primary } = scenarioHeadline(plan, DEFAULT_INFLATION_RATE, undefined, undefined, fromToday)
    expect(primary).toMatch(
      / reaches FI around [A-Z][a-z]{2} 20\d\d\. From your latest check-in, around [A-Z][a-z]{2} 20\d\d\.$/,
    )
    // Already past the target at today's balance.
    const rich = planFromToday(plan, { investedCents: 2_000_000_00, date: '2026-01-01' }, 0.02)
    expect(scenarioHeadline(plan, DEFAULT_INFLATION_RATE, undefined, undefined, rich).primary).toMatch(
      /\. At your latest check-in you are already there\.$/,
    )
    expect(scenarioHeadline(plan, DEFAULT_INFLATION_RATE).primary).not.toContain('latest check-in')
  })

  it('still says FI for the restart when the plan itself does not reach it in its horizon', () => {
    // 90.000 a year to live on is a 2,25M target that 1.000 a month on 50.000 never gets near in 25 years, but a restart from 1,9M does.
    const plan = {
      ...base,
      planStartDate: '2024-01-01',
      horizonYears: 25,
      startInvestedCents: 50_000_00,
      annualSpendCents: 90_000_00,
      isActive: true,
    }
    const fromToday = planFromToday(plan, { investedCents: 1_900_000_00, date: '2028-06-01' }, DEFAULT_INFLATION_RATE)
    const { primary } = scenarioHeadline(plan, DEFAULT_INFLATION_RATE, undefined, undefined, fromToday)
    expect(primary).toMatch(/^Rent & invest\. From your latest check-in, it reaches FI around [A-Z][a-z]{2} 20\d\d\.$/)
  })

  it("gives the plan's FI and its restart's as the same month for a restart exactly on the plan, not as years from two starts", () => {
    const plan = { ...base, planStartDate: '2024-01-01', isActive: true }
    const date = '2027-03-05'
    const onLine = realToNominal(
      planValueAtDate(plan, date, DEFAULT_INFLATION_RATE)!,
      '2024-01-01',
      date,
      DEFAULT_INFLATION_RATE,
    )
    const fromToday = planFromToday(plan, { investedCents: onLine, date }, DEFAULT_INFLATION_RATE)
    const { primary } = scenarioHeadline(plan, DEFAULT_INFLATION_RATE, undefined, undefined, fromToday)
    expect(primary).toMatch(/ reaches FI around ([A-Z][a-z]{2} 20\d\d)\. From your latest check-in, around \1\.$/)
  })

  it('shows plan and actual saving when they differ', () => {
    const secondary = secondLine(base, DEFAULT_INFLATION_RATE, 72_000)
    expect(secondary).toContain('The plan is 1.000,00 € a month, and you have invested 720,00 € a month on average.')
  })

  it('omits the average invested when it matches plan', () => {
    const secondary = secondLine(base, DEFAULT_INFLATION_RATE, 100_000)
    expect(secondary).not.toContain('you have invested')
  })

  describe('for a plan that changes its monthly amount', () => {
    const stepped: GoalScenario = {
      ...base,
      planStartDate: '2026-01-01',
      contributionSchedule: [
        { from: '2026-06', monthlyCents: 200_000 },
        { from: '2028-03', monthlyCents: 300_000 },
      ],
    }
    const at = (
      today: string,
      actual?: number,
      plannedAverageCents = 150_000,
    ) => secondLine(stepped, DEFAULT_INFLATION_RATE, actual, undefined, null, { today, plannedAverageCents })

    it('says what the plan invests today, and the change after it', () => {
      expect(at('2026-03-10')).toContain("The plan is 1.000,00 € a month (2.000,00 € from Jun '26).")
      expect(at('2026-09-10')).toContain("The plan is 2.000,00 € a month (3.000,00 € from Mar '28).")
      expect(at('2028-04-10')).toContain('The plan is 3.000,00 € a month.')
      expect(at('2028-04-10')).not.toContain(' from ')
    })

    it('sets the pace against the average the plan had over those months, not the starting amount', () => {
      // 1,500 kept against a planned average of 1,500 is on plan, though the plan started at 1,000.
      expect(at('2026-09-10', 150_000)).not.toContain('you have invested')
      expect(at('2026-09-10', 120_000)).toContain('you have invested 1.200,00 € a month on average.')
    })

    it('is the old line for a plan that never changes it, and when it is not told the date', () => {
      expect(secondLine(base, DEFAULT_INFLATION_RATE, 72_000)).toContain(
        'The plan is 1.000,00 € a month, and you have invested',
      )
      expect(secondLine(stepped, DEFAULT_INFLATION_RATE)).toContain('The plan is 1.000,00 € a month.')
      expect(secondLine(stepped, DEFAULT_INFLATION_RATE)).not.toContain(' from ')
    })
  })
})
