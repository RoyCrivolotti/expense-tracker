import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HORIZON_YEARS,
  DEFAULT_REAL_RETURN,
  DEFAULT_RETIREMENT_YEARS,
  NEW_PLAN_RETIREMENT_YEARS,
  NEW_PLAN_WITHDRAWAL_RATE,
  recommendedWithdrawalRate,
} from '#src/engine/index.ts'
import { makeDataset, makeWealthAccount, makeWealthCheckin } from '#src/testing/factories.ts'
import { todayIso } from '#src/ui/components/transactionFormState.ts'
import { draftFromDataset } from './goalsDefaults'

describe('draftFromDataset', () => {
  it('starts from the latest check-in, on the day it was taken', () => {
    const broker = makeWealthAccount({ id: 1, kind: 'investment' })
    const savings = makeWealthAccount({ id: 2, kind: 'cash' })
    const dataset = makeDataset({
      wealthAccounts: [broker, savings],
      wealthCheckins: [
        makeWealthCheckin({
          id: 1,
          checkinDate: '2026-08-05',
          entries: [
            { accountId: 1, valueCents: 11_000_000 },
            { accountId: 2, valueCents: 6_000_000 },
          ],
        }),
        makeWealthCheckin({
          id: 2,
          checkinDate: '2026-09-11',
          entries: [
            { accountId: 1, valueCents: 11_700_000 },
            { accountId: 2, valueCents: 6_900_000 },
          ],
        }),
      ],
    })

    const draft = draftFromDataset(dataset, 40_000)

    // Invested only: the plan projects the portfolio, and cash is not part of it.
    expect(draft.startInvestedCents).toBe(11_700_000)
    expect(draft.planStartDate).toBe('2026-09-11')
    expect(draft.monthlyContributionCents).toBe(40_000)
  })

  it('starts a new plan at a 5% return after inflation, the long-run record for world stocks', () => {
    expect(draftFromDataset(makeDataset(), 0).expectedRealReturn).toBe(0.05)
    expect(DEFAULT_REAL_RETURN).toBe(0.05)
  })

  it('starts a new plan with the money lasting 40 years at 3,5%, since a retirement that early is long and 4% was the rule for 30', () => {
    const draft = draftFromDataset(makeDataset(), 0)
    expect(draft.retirementYears).toBe(40)
    expect(draft.safeWithdrawalRate).toBe(0.035)
    expect(NEW_PLAN_RETIREMENT_YEARS).toBe(40)
    // The rate is the guide for those years, so changing the years later still moves it with them until it is set by hand.
    expect(NEW_PLAN_WITHDRAWAL_RATE).toBe(recommendedWithdrawalRate(NEW_PLAN_RETIREMENT_YEARS))
  })

  it('leaves 30 years for a scenario that says nothing, as every saved one that predates the field was drawn', () => {
    expect(DEFAULT_RETIREMENT_YEARS).toBe(30)
  })

  it('never seeds a contribution below zero', () => {
    expect(draftFromDataset(makeDataset(), -40_000).monthlyContributionCents).toBe(0)
  })

  it('starts from zero today when nothing has been checked in yet', () => {
    const draft = draftFromDataset(makeDataset(), 0)

    expect(draft.startInvestedCents).toBe(0)
    expect(draft.planStartDate).toBe(todayIso())
    expect(draft.name).toBe('New plan')
    expect(draft.expectedRealReturn).toBe(DEFAULT_REAL_RETURN)
    expect(draft.horizonYears).toBe(DEFAULT_HORIZON_YEARS)
    expect(draft.housePurchaseYear).toBeNull()
    expect(draft.lifeEvents).toEqual([])
  })
})
