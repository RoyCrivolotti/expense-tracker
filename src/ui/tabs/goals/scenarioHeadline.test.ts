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

describe('scenarioHeadline', () => {
  it("says which euros the net worth at the end is in: the plan's, named by the year it starts", () => {
    expect(scenarioHeadline({ ...base, planStartDate: '2026-01-01' }, DEFAULT_INFLATION_RATE).secondary).toContain(
      ' net worth @ 30y in 2026 euros',
    )
    expect(scenarioHeadline(base, DEFAULT_INFLATION_RATE).secondary).toContain(" net worth @ 30y in today's euros")
  })

  it('rounds the net worth at the end, a projection decades out, and leaves what is invested a month in full', () => {
    const line = scenarioHeadline({ ...base, monthlyContributionCents: 40_050 }, DEFAULT_INFLATION_RATE).secondary
    expect(line).toMatch(/^\d+,\d\dM € net worth @ 30y/)
    expect(line).toContain('plan 400,50 €/mo')
    const small = scenarioHeadline(
      { ...base, startInvestedCents: 12_345_67, monthlyContributionCents: 0, expectedRealReturn: 0, horizonYears: 1 },
      DEFAULT_INFLATION_RATE,
    ).secondary
    expect(small).toMatch(/^12k € net worth @ 1y/)
  })

  it('includes short name and FI year in primary line', () => {
    const { primary } = scenarioHeadline(base, DEFAULT_INFLATION_RATE)
    expect(primary).toMatch(/^Rent & invest/)
    expect(primary).toContain('FI year')
  })

  it('adds the FI month counted from today when the plan is restarted from a check-in', () => {
    const plan = { ...base, planStartDate: '2024-01-01', isActive: true }
    const fromToday = planFromToday(plan, { investedCents: 900_000_00, date: '2026-01-01' }, 0.02)
    const { primary } = scenarioHeadline(plan, DEFAULT_INFLATION_RATE, undefined, undefined, fromToday)
    expect(primary).toMatch(/ · FI around [A-Z][a-z]{2} 20\d\d · from today, around [A-Z][a-z]{2} 20\d\d$/)
    // Already past the target at today's balance.
    const rich = planFromToday(plan, { investedCents: 2_000_000_00, date: '2026-01-01' }, 0.02)
    expect(scenarioHeadline(plan, DEFAULT_INFLATION_RATE, undefined, undefined, rich).primary).toMatch(
      /FI at today's balance$/,
    )
    expect(scenarioHeadline(plan, DEFAULT_INFLATION_RATE).primary).not.toContain('from today')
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
    expect(primary).toMatch(/^Rent & invest · from today, FI around [A-Z][a-z]{2} 20\d\d$/)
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
    expect(primary).toMatch(/ · FI around ([A-Z][a-z]{2} 20\d\d) · from today, around \1$/)
  })

  it('shows plan and actual saving when they differ', () => {
    const { secondary } = scenarioHeadline(base, DEFAULT_INFLATION_RATE, 72_000)
    expect(secondary).toContain('plan ')
    expect(secondary).toContain('/mo')
    expect(secondary).toContain('actual avg')
  })

  it('omits actual avg when it matches plan', () => {
    const { secondary } = scenarioHeadline(base, DEFAULT_INFLATION_RATE, 100_000)
    expect(secondary).not.toContain('actual avg')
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
    ) =>
      scenarioHeadline(stepped, DEFAULT_INFLATION_RATE, actual, undefined, null, { today, plannedAverageCents })
        .secondary

    it('says what the plan invests today, and the change after it', () => {
      expect(at('2026-03-10')).toContain("plan 1.000,00 €/mo (2.000,00 € from Jun '26)")
      expect(at('2026-09-10')).toContain("plan 2.000,00 €/mo (3.000,00 € from Mar '28)")
      expect(at('2028-04-10')).toContain('plan 3.000,00 €/mo')
      expect(at('2028-04-10')).not.toContain(' from ')
    })

    it('sets the pace against the average the plan had over those months, not the starting amount', () => {
      // 1,500 kept against a planned average of 1,500 is on plan, though the plan started at 1,000.
      expect(at('2026-09-10', 150_000)).not.toContain('actual avg')
      expect(at('2026-09-10', 120_000)).toContain('actual avg 1.200,00 €/mo invested')
    })

    it('is the old line for a plan that never changes it, and when it is not told the date', () => {
      expect(scenarioHeadline(base, DEFAULT_INFLATION_RATE, 72_000).secondary).toContain(
        'plan 1.000,00 €/mo · actual avg',
      )
      expect(scenarioHeadline(stepped, DEFAULT_INFLATION_RATE).secondary).toContain('plan 1.000,00 €/mo')
      expect(scenarioHeadline(stepped, DEFAULT_INFLATION_RATE).secondary).not.toContain(' from ')
    })
  })
})
