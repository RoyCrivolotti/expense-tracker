/**
 * The demo's Goals plans and milestones, at the demo ledger's own scale: someone paid 3,200 € a month who has about
 * 12,600 € invested at the first check-in and puts 400 € a month into an index fund. Each plan fills every field the
 * Goals screens read, so life events, contribution steps, home costs and the retirement length all show something.
 */
import { day, shiftMonth, stamp } from './calendar'
import type { Row } from './model'

interface Plan {
  name: string
  color: string
  monthly: number
  house: { price: number; year: number | null; carry: number }
  spend: number
  retirementYears: number
  lifeEvents: Array<{ year: number; amountCents: number; label: string }>
  /** Months after the plan start, and the monthly amount from then on. */
  steps: Array<[after: number, monthlyCents: number]>
}

const PLANS: Plan[] = [
  {
    name: 'Keep renting',
    color: '#6366f1',
    monthly: 40_000,
    house: { price: 26_000_000, year: null, carry: 0.015 },
    spend: 2_400_000,
    retirementYears: 35,
    lifeEvents: [
      { year: 3, amountCents: -900_000, label: 'Second-hand car' },
      { year: 8, amountCents: 500_000, label: 'Bonus' },
    ],
    steps: [[12, 60_000]],
  },
  {
    name: 'Buy a flat in five years',
    color: '#10b981',
    monthly: 60_000,
    house: { price: 26_000_000, year: 5, carry: 0.012 },
    spend: 2_200_000,
    retirementYears: 35,
    lifeEvents: [{ year: 5, amountCents: -400_000, label: 'Furniture' }],
    steps: [[24, 70_000]],
  },
  {
    name: 'Save harder, then a break',
    color: '#f59e0b',
    monthly: 80_000,
    house: { price: 26_000_000, year: null, carry: 0.015 },
    spend: 2_000_000,
    retirementYears: 40,
    lifeEvents: [],
    steps: [
      [18, 0],
      [24, 80_000],
    ],
  },
]

/** Brokerage at the first check-in, which every plan starts from. */
export const FIRST_INVESTED_CENTS = 1_260_000

/**
 * The plans start on the first check-in, so Progress can say whether the active one, the first, is ahead or behind.
 * `annual_contribution_growth` is written as 0: the app no longer reads it, and contribution steps replace it.
 */
export function scenarioRows(
  owner: string,
  first: string,
): Row[] {
  const start = day(first, 28)
  return PLANS.map((p, i) => ({
    id: i + 1,
    owner,
    name: p.name,
    color: p.color,
    sort_order: i,
    start_invested_cents: FIRST_INVESTED_CENTS,
    monthly_contribution_cents: p.monthly,
    annual_contribution_growth: 0,
    expected_real_return: 0.05,
    horizon_years: 40,
    house_price_cents: p.house.price,
    down_payment_fraction: 0.2,
    house_purchase_year: p.house.year,
    transaction_costs_cents: 2_200_000,
    mortgage_term_years: 25,
    mortgage_rate_annual: 0.032,
    house_appreciation_rate: 0.02,
    rent_monthly_cents: 95_000,
    annual_spend_cents: p.spend,
    safe_withdrawal_rate: 0.035,
    life_events: JSON.stringify(p.lifeEvents),
    contribution_schedule: JSON.stringify(
      p.steps.map(([after, monthlyCents]) => ({ from: shiftMonth(first, after), monthlyCents })),
    ),
    home_carry_rate: p.house.carry,
    retirement_years: p.retirementYears,
    is_active: i === 0 ? 1 : 0,
    plan_start_date: start,
    created_at: stamp(day(first, 1)),
    updated_at: stamp(day(first, 1)),
  }))
}

/** Milestones the demo reaches over its life, the first already behind it, with one target date. */
export function demoMilestones(today: string): Array<{ amountCents: number; label: string; targetDate?: string }> {
  return [
    { amountCents: 1_000_000, label: 'First 10k' },
    { amountCents: 2_500_000, label: '' },
    { amountCents: 5_000_000, label: 'Flat deposit', targetDate: `${Number(today.slice(0, 4)) + 4}-12-31` },
    { amountCents: 10_000_000, label: 'Six figures' },
    { amountCents: 25_000_000, label: '' },
  ]
}
