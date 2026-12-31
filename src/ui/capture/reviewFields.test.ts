import { describe, expect, it } from 'vitest'
import { makeTransaction } from '#src/testing/factories.ts'
import { pushAt, arrivedAt, askedAgainst, makeRecommendation, makeReviewModel } from '#src/testing/reviewKit.ts'
import { buildMerchantIndex } from '#src/domain/capture/review.ts'
import { buildExpenseModel } from '../buildExpenseModel'
import { describeRecommendation, seedOf } from './reviewFields'
import { transactionOf } from './reviewSent'

const model = makeReviewModel()
const merchants = buildMerchantIndex(model.dataset.transactions, '2026-11-14')
const view = (over = {}) => describeRecommendation(makeRecommendation(over), model, merchants)

const suggestion = (over = {}) => ({
  description: 'Morning coffee',
  categoryId: 2,
  type: 'expense' as const,
  accountId: 1,
  amountCents: 1250,
  sightings: 3,
  settled: true,
  reasons: [],
  ...over,
})

describe('describeRecommendation with the server’s suggestion', () => {
  it('prefers the person’s own description and category from the server over the rows the app holds', () => {
    const v = view({ suggestion: suggestion() })

    expect(v).toMatchObject({
      description: 'Morning coffee',
      fromHistory: true,
      categoryId: 2,
      categoryName: 'Groceries',
      oneTap: true,
      reasons: [],
    })
  })

  it('reads a merchant the phone has never seen typed', () => {
    const v = view({ merchantRaw: 'BRAND NEW PLACE', suggestion: suggestion() })

    expect(v).toMatchObject({ description: 'Morning coffee', categoryId: 2, oneTap: true })
  })

  it('falls back to the rows the app holds when the server names no description', () => {
    const v = view({ suggestion: suggestion({ description: null, categoryId: null, sightings: 0, settled: false }) })

    expect(v).toMatchObject({ description: 'Cafe Example', categoryId: 1, oneTap: true })
  })

  it('maps the server’s votes onto the one-tap rule: one vote is still being learned, a tie is not settled', () => {
    const once = { sightings: 1, settled: false }
    expect(view({ merchantRaw: 'FERRETERIA EJEMPLO', suggestion: suggestion(once) }).reasons).toEqual([
      'still-learning',
    ])
    // This one's bank name is also in the rows typed by hand, under the bank's own name: two names for one shop.
    expect(view({ suggestion: suggestion(once) }).reasons).toEqual(['mixed-description'])
    expect(view({ suggestion: suggestion({ sightings: 4, settled: false }) }).reasons).toEqual(['mixed-description'])
  })

  describe('a description saved only under another spelling of the shop', () => {
    const elsewhere = suggestion({ description: 'Bakery', sightings: 5, settled: false, otherSpelling: true })

    it('fills the form for a bank text nobody typed, and asks for a look: "New spelling", never one tap', () => {
      const v = view({ merchantRaw: 'PAYCO*BAKERY NORTE', suggestion: elsewhere })
      expect(v).toMatchObject({ description: 'Bakery', fromHistory: true, categoryId: 2, oneTap: false })
      expect(v.reasons).toEqual(['new-spelling'])
    })

    it('holds no tap even if a server called it settled', () => {
      const v = view({ merchantRaw: 'PAYCO*BAKERY NORTE', suggestion: { ...elsewhere, settled: true } })
      expect(v).toMatchObject({ oneTap: false, reasons: ['new-spelling'] })
    })

    it('gives way to what the person typed by hand for this exact text, which keeps its one tap', () => {
      // "Cafe Example" is typed twice in the rows the app holds: that is this text's own history.
      const v = view({ suggestion: elsewhere })
      expect(v).toMatchObject({ description: 'Cafe Example', categoryId: 1, oneTap: true, reasons: [] })
    })
  })

  it('hands the form the names the shop was saved under, and stays ready for one tap when its own name is settled', () => {
    const names = {
      shown: [
        { description: 'Morning coffee', categoryId: 2, exact: true },
        { description: 'Team breakfast', categoryId: 3, exact: false },
      ],
      total: 2,
    }
    const v = view({ suggestion: suggestion({ names }) })
    expect(v).toMatchObject({ oneTap: true, reasons: [] })
    expect(seedOf(v).names).toEqual({
      options: [
        { description: 'Morning coffee', categoryId: 2, detail: 'Groceries' },
        // Its category is no longer in use, so the name is offered alone.
        { description: 'Team breakfast', categoryId: null, detail: '' },
      ],
      more: 0,
    })
    expect(seedOf(view({ suggestion: suggestion() }))).not.toHaveProperty('names')
  })

  it('takes the amount, type and account the wording taught, and says so when the amount was re-read', () => {
    const v = view({
      accountId: null,
      amountCents: 123400,
      suggestion: suggestion({ amountCents: 1234, type: 'refund', reasons: ['amount-relearned'] }),
    })

    expect(v).toMatchObject({
      amountCents: 1234,
      type: 'refund',
      accountId: 1,
      accountName: 'Main Debit',
      reasons: ['amount-relearned', 'refund'],
      oneTap: false,
    })
  })

  it('sends a wording the person has never accepted to Review', () => {
    const v = view({ suggestion: suggestion({ reasons: ['new-shape'] }) })

    expect(v).toMatchObject({ reasons: ['new-shape'], oneTap: false })
    expect(transactionOf(v)).toBeNull()
  })

  it('still checks that a suggested category or account is in use', () => {
    const v = view({
      merchantRaw: 'ARCHIVE SHOP',
      accountId: null,
      suggestion: suggestion({ categoryId: 99, accountId: 99 }),
    })

    expect(v).toMatchObject({ categoryId: null, accountId: null })
    expect(v.reasons).toEqual(expect.arrayContaining(['no-category', 'no-account']))
  })

  it('adds the suggested fields in one tap', () => {
    expect(transactionOf(view({ suggestion: suggestion() }))).toMatchObject({
      description: 'Morning coffee',
      categoryId: 2,
      amountCents: 1250,
      accountId: 1,
    })
  })
})

describe('describeRecommendation', () => {
  const withRows = (descriptions: string[]) => {
    const rows = descriptions.map((description, i) =>
      makeTransaction({
        id: 100 + i,
        description,
        categoryId: 1,
        date: `2026-10-${String(10 + i).padStart(2, '0')}`,
        amountCents: 400,
      }),
    )
    const own = buildExpenseModel({ ...model.dataset, transactions: rows })
    return describeRecommendation(makeRecommendation(), own, buildMerchantIndex(own.dataset.transactions, '2026-11-14'))
  }

  it('sends a merchant the person types two ways equally often to Review, with the winner prefilled', () => {
    const v = withRows(['Cafe Example 1', 'Cafe Example 2', 'Cafe Example 1', 'Cafe Example 2'])

    expect(v.oneTap).toBe(false)
    expect(v.reasons).toEqual(['mixed-description'])
    expect(v.description).toBe('Cafe Example 2')
  })

  it('still allows one tap when one description leads strictly, and suggests it over a newer one-off', () => {
    const v = withRows(['Cafe Example', 'Cafe Example', 'Cafe Example 7'])

    expect(v).toMatchObject({ oneTap: true, reasons: [], description: 'Cafe Example' })
  })

  it('fills all seven fields for a known merchant and allows one tap', () => {
    const v = view()

    expect(v).toMatchObject({
      type: 'expense',
      amountCents: 1250,
      description: 'Cafe Example',
      fromHistory: true,
      categoryId: 1,
      categoryName: 'Eating out',
      accountId: 1,
      accountName: 'Main Debit',
      date: '2026-11-10',
      budgetMonth: '2026-11',
      reasons: [],
      oneTap: true,
    })
    expect(v.time).toMatch(/^\d\d:\d\d$/)
  })

  it('computes the budget month from the payment, never a fixed one', () => {
    expect(
      view({ localDate: '2026-09-14', occurredAt: pushAt(2026, 9, 14), createdAt: arrivedAt(2026, 9, 14) }).budgetMonth,
    ).toBe('2026-09')
  })

  it('wants a look at a merchant seen once, and shows the bank text as its name', () => {
    const v = view({ merchantRaw: 'ONCE SHOP 12' })

    expect(v.reasons).toEqual(['still-learning'])
    expect(v.oneTap).toBe(false)
  })

  it('wants a look at a merchant never seen, with no category', () => {
    const v = view({ merchantRaw: 'BRAND NEW PLACE' })

    expect(v.reasons).toEqual(['no-category', 'new-merchant'])
    expect(v.description).toBe('BRAND NEW PLACE')
    expect(v.fromHistory).toBe(false)
  })

  it('does not use a category that is no longer in use', () => {
    const v = view({ merchantRaw: 'ARCHIVE SHOP' })

    expect(v.categoryId).toBeNull()
    expect(v.categoryName).toBeNull()
    expect(v.reasons).toContain('no-category')
  })

  it('wants a look when the card is not mapped to an account, or maps to one that is gone', () => {
    expect(view({ accountId: null }).reasons).toContain('no-account')
    expect(view({ accountId: 99 }).reasons).toContain('no-account')
  })

  it('wants a look with no merchant text, no amount, another currency, or no suggested type', () => {
    expect(view({ merchantRaw: null }).reasons).toContain('no-merchant')
    expect(view({ merchantRaw: '  ' }).reasons).toContain('no-merchant')
    expect(view({ amountCents: null }).reasons).toContain('no-amount')
    expect(view({ currency: 'USD' }).reasons).toContain('foreign')
    expect(view({ suggestedType: null }).reasons).toContain('own-money')
  })

  it('wants a look near the end of a month and when the push arrived in a later month', () => {
    expect(
      view({
        localDate: '2026-11-30',
        occurredAt: pushAt(2026, 11, 30, 23, 52),
        createdAt: arrivedAt(2026, 11, 30, 23, 53),
      }).reasons,
    ).toContain('month-edge')
    expect(
      view({ localDate: '2026-11-30', occurredAt: pushAt(2026, 11, 30, 18), createdAt: arrivedAt(2026, 12, 1, 0, 19) })
        .reasons,
    ).toContain('month-edge')
  })

  it('has no clock for a row written in UTC: next to a month end it wants a look, in mid-month it does not', () => {
    const utc = (localDate: string) => view({ localDate, occurredAt: `${localDate}T22:52:07.000Z` })

    expect(utc('2026-11-30').reasons).toContain('month-edge')
    expect(utc('2026-11-30').time).toBeNull()
    expect(utc('2026-11-15').reasons).not.toContain('month-edge')
  })

  it("reads the payment's own time, so it does not depend on the zone of this device", () => {
    const v = view({
      localDate: '2026-11-30',
      occurredAt: pushAt(2026, 11, 30, 23, 30),
      createdAt: arrivedAt(2026, 11, 30, 23, 31),
    })

    expect(v.time).toBe('23:30')
    expect(v.clock.minuteOfDay).toBe(23 * 60 + 30)
    expect(v.edgeDays).toEqual(['2026-12-01'])
  })

  it('follows the rollover day setting: the evening before it is a budget month edge and the calendar month end is not', () => {
    const rollover = buildExpenseModel({
      ...model.dataset,
      settings: { ...model.dataset.settings, budgetRolloverDay: 15 },
    })
    const at = (day: number) =>
      describeRecommendation(
        makeRecommendation({
          localDate: `2026-11-${day}`,
          occurredAt: pushAt(2026, 11, day, 23, 30),
          createdAt: arrivedAt(2026, 11, day, 23, 31),
        }),
        rollover,
        merchants,
      )

    expect(at(14).reasons).toContain('month-edge')
    expect(at(14).edgeDays).toEqual(['2026-11-15'])
    expect(at(30).reasons).not.toContain('month-edge')
  })

  it('takes the budget month from the same rule for the payment day and the day an hour away', () => {
    const v = view({
      localDate: '2026-12-31',
      occurredAt: pushAt(2026, 12, 31, 23, 30),
      createdAt: arrivedAt(2026, 12, 31, 23, 31),
    })

    expect(v.budgetMonth).toBe('2026-12')
    expect(v.edgeDays).toEqual(['2027-01-01'])
  })

  it('wants a look, and not one tap, when the server says a typed row looks the same', () => {
    const v = view({ samePayment: askedAgainst({ transactionId: 9, description: 'Cafe', date: '2026-11-09' }) })

    expect(v.reasons).toEqual(['same-payment'])
    expect(v.oneTap).toBe(false)
  })

  it('leaves the time out when the push time cannot be read', () => {
    expect(view({ occurredAt: 'not a date', createdAt: 'nor this' }).time).toBeNull()
  })
})

describe('seedOf', () => {
  it('carries what is known, and the recommendation to settle', () => {
    expect(seedOf(view())).toEqual({
      recommendationId: '0b0c0d0e-1111-4222-8333-444455556661',
      date: '2026-11-10',
      budgetMonth: '2026-11',
      amountCents: 1250,
      type: 'expense',
      description: 'Cafe Example',
      accountId: 1,
      categoryId: 1,
    })
  })

  it('leaves out what is not known: no euros from another currency, no type for own money, no description with no merchant', () => {
    const seed = seedOf(view({ merchantRaw: null, currency: 'USD', suggestedType: null, accountId: null }))

    expect(seed).toEqual({
      recommendationId: '0b0c0d0e-1111-4222-8333-444455556661',
      date: '2026-11-10',
      budgetMonth: '2026-11',
      categoryId: 0,
    })
  })

  it('asks for the category with the empty choice when there is no suggestion, so the form cannot fall back on its first one', () => {
    expect(seedOf(view({ merchantRaw: 'BRAND NEW PLACE' })).categoryId).toBe(0)
    expect(seedOf(view({ merchantRaw: 'ARCHIVE SHOP' })).categoryId).toBe(0)
    expect(seedOf(view()).categoryId).toBe(1)
  })

  it('starts a merchant never typed from the bank text without its store number, and a known one from how it was typed', () => {
    expect(seedOf(view({ merchantRaw: 'BRAND NEW PLACE 0042' })).description).toBe('BRAND NEW PLACE')
    expect(seedOf(view()).description).toBe('Cafe Example')
  })

  it('carries the month-end note for a payment near a month end, and none otherwise', () => {
    const edge = seedOf(
      view({
        localDate: '2026-11-30',
        occurredAt: pushAt(2026, 11, 30, 23, 52),
        createdAt: arrivedAt(2026, 11, 30, 23, 53),
      }),
    )

    expect(edge.notice?.alternate.date).toBe('2026-12-01')
    expect(seedOf(view())).not.toHaveProperty('notice')
  })

  it('leaves out an amount the push did not have', () => {
    expect(seedOf(view({ amountCents: null }))).not.toHaveProperty('amountCents')
  })
})

describe('the card to ask about', () => {
  const card = { source: 'iberia' as const, digits: '4821' }
  const remember = () => Promise.resolve(null)

  it('is asked when the push showed a card and no account is known for it', () => {
    expect(view({ card, accountId: null }).askCard).toEqual(card)
  })

  it('is asked again when the account it was linked to has been deleted', () => {
    expect(view({ card, accountId: 99 }).askCard).toEqual(card)
  })

  it('is not asked when the account is known, or when the push showed no digits', () => {
    expect(view({ card, accountId: 1 }).askCard).toBeNull()
    expect(view({ card: null, accountId: null }).askCard).toBeNull()
    expect(view({ accountId: null }).askCard).toBeNull()
  })

  it('goes into the form seed with nothing answered and remembering on, only when there is something to remember with', () => {
    const asked = view({ card, accountId: null })

    expect(seedOf(asked, remember).accountId).toBe(0)
    expect(seedOf(asked, remember).card).toEqual({
      ...card,
      answer: { accountId: null, remember: true },
      unanswered: 'Choose the account for the number ending 4821 first',
      remember,
    })
    expect(seedOf(asked)).not.toHaveProperty('card')
    expect(seedOf(asked)).not.toHaveProperty('accountId')
    expect(seedOf(view({ card, accountId: 1 }), remember)).not.toHaveProperty('card')
  })
})

describe('an archived account', () => {
  it('is not an account for one tap: the payment goes to Review and asks about its card', () => {
    const v = view({ accountId: 3, card: { source: 'iberia', digits: '4821' } })

    expect(v.accountId).toBeNull()
    expect(v.accountName).toBeNull()
    expect(v.reasons).toContain('no-account')
    expect(v.oneTap).toBe(false)
    expect(v.askCard).toEqual({ source: 'iberia', digits: '4821' })
    expect(transactionOf(v)).toBeNull()
  })
})

describe('one tap is never a no-op', () => {
  it('for every suggested type and amount, a payment is either added as a real row or sent to Review', () => {
    for (const suggestedType of ['expense', 'income', 'refund', 'investment', null] as const) {
      for (const amountCents of [null, 0, 1250]) {
        const v = view({ suggestedType, amountCents })
        expect(transactionOf(v) !== null, `${suggestedType} ${amountCents}`).toBe(v.oneTap)
      }
    }
  })

  it('sends an investment, a refund and a zero amount to Review with a reason that says so', () => {
    expect(view({ suggestedType: 'investment' }).reasons).toEqual(['own-money'])
    expect(view({ suggestedType: 'refund' }).reasons).toEqual(['refund'])
    expect(view({ amountCents: 0 }).reasons).toEqual(['zero-amount'])
  })
})

describe('transactionOf', () => {
  it('is the exact transaction one tap adds', () => {
    expect(transactionOf(view())).toEqual({
      date: '2026-11-10',
      budgetMonth: '2026-11',
      description: 'Cafe Example',
      accountId: 1,
      categoryId: 1,
      type: 'expense',
      amountCents: 1250,
      cancelled: false,
      flagId: null,
    })
  })

  it('is null for a refund even when a caller asks for one tap, as it is for an investment', () => {
    for (const type of ['refund', 'investment'] as const)
      expect(transactionOf({ ...view(), type, oneTap: true })).toBeNull()
  })

  it('is null for any payment in doubt, so one tap cannot add it', () => {
    expect(transactionOf(view({ merchantRaw: 'BRAND NEW PLACE' }))).toBeNull()
    expect(
      transactionOf(view({ samePayment: askedAgainst({ transactionId: 9, description: 'Cafe', date: '2026-11-09' }) })),
    ).toBeNull()
    expect(transactionOf(view({ currency: 'USD' }))).toBeNull()
  })

  it('is null for an investment, which a person picks and one tap never suggests', () => {
    const v = { ...view(), type: 'investment' as const }

    expect(transactionOf(v)).toBeNull()
  })
})
