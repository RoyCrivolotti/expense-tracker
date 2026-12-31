import { describe, expect, it, vi } from 'vitest'
import {
  MIN_SIGHTINGS,
  buildMerchantIndex,
  merchantHistory,
  reviewReasons,
  type HistoryRow,
  type ReviewFacts,
} from './review'

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  id: 1,
  date: '2026-10-01',
  description: 'Cafe Example',
  type: 'expense',
  categoryId: 3,
  cancelled: false,
  ...over,
})

const TODAY = '2026-11-14'
const history = (
  rows: HistoryRow[],
  bank = 'CAFE EXAMPLE 0042',
) => merchantHistory(buildMerchantIndex(rows, TODAY), bank)
const rows = (
  n: number,
  over: Partial<HistoryRow> = {},
  from = 100,
): HistoryRow[] => Array.from({ length: n }, (_, i) => row({ id: from + i, date: `2026-0${(i % 9) + 1}-10`, ...over }))

describe('merchantHistory', () => {
  it('knows a typed name whose every word holds a digit', () => {
    expect(history(rows(2, { description: '9Flowers' }), '9FLOWERS 0042')).toMatchObject({
      sightings: 2,
      label: '9Flowers',
    })
    expect(history(rows(2, { description: '2026' }), '2026')).toMatchObject({ sightings: 0 })
  })

  it('knows a typed name that ends in the mark the bank’s text no longer has, and the other way round', () => {
    expect(history(rows(2, { description: 'Corner Kiosk!' }), 'CORNER KIOSK')).toMatchObject({
      sightings: 2,
      label: 'Corner Kiosk!',
      settled: true,
    })
    // A payment that waits since before the mark was taken off still has it.
    expect(history(rows(2, { description: 'Corner Kiosk' }), 'CORNER KIOSK?')).toMatchObject({ sightings: 2 })
    expect(history(rows(2, { description: '?' }), '!')).toMatchObject({ sightings: 0 })
  })

  it('counts typed expenses with the merchant name and reads the usual description and category', () => {
    const held = [
      row({ id: 1, date: '2026-09-01', description: 'cafe example', categoryId: 5 }),
      row({ id: 2, date: '2026-10-05', description: 'Cafe Example ', categoryId: 3 }),
      row({ id: 3, date: '2026-10-05', description: 'Café Example', categoryId: 3 }),
    ]

    expect(history(held)).toEqual({ sightings: 3, label: 'Café Example', categoryId: 3, settled: true })
  })

  it('prefers the usual description to a newer one-off', () => {
    // The merchant key drops words that hold a digit, so "Cafe Example 7" is this merchant under another description.
    const held = [
      ...rows(4, { description: 'Cafe Example' }),
      row({ id: 900, date: '2026-11-10', description: 'Cafe Example 7', categoryId: 9 }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'Cafe Example', categoryId: 3, settled: true })
  })

  it('lets a rename that has become the majority overtake the old name, and spells it as last typed', () => {
    const held = [
      ...rows(2, { description: 'Cafe Example', date: '2026-03-01' }),
      row({ id: 50, date: '2026-09-01', description: 'cafe example 9' }),
      row({ id: 51, date: '2026-10-01', description: 'CAFE EXAMPLE 9' }),
      row({ id: 52, date: '2026-11-01', description: 'Café Example 9' }),
    ]

    expect(history(held)).toMatchObject({ label: 'Café Example 9', settled: true })
  })

  it('does not count an old majority outside the window', () => {
    const held = [
      ...rows(5, { description: 'Cafe Example 8', date: '2025-06-01' }),
      row({ id: 60, date: '2026-09-01', description: 'Cafe Example' }),
      row({ id: 61, date: '2026-10-01', description: 'Cafe Example' }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'Cafe Example', sightings: 7, settled: true })
  })

  // Three rows of one description on `edge` against two recent rows of another: the three win only if `edge` is in the window.
  const winnerWith = (
    today: string,
    edge: string,
  ) => {
    const held = [
      ...[1, 2, 3].map((id) => row({ id, date: edge, description: 'Cafe Example 2' })),
      ...[4, 5].map((id) => row({ id, date: today, description: 'Cafe Example 1' })),
    ]
    return merchantHistory(buildMerchantIndex(held, today), 'Cafe Example').label
  }

  it('counts a row exactly one year back and not the day before', () => {
    expect(winnerWith('2027-01-14', '2026-01-14')).toBe('Cafe Example 2')
    expect(winnerWith('2027-01-14', '2026-01-13')).toBe('Cafe Example 1')
  })

  it('clamps the window start on a short month', () => {
    // A year before 29 Feb 2028 is 28 Feb 2027, since 2027 has no 29 Feb.
    expect(winnerWith('2028-02-29', '2027-02-28')).toBe('Cafe Example 2')
    expect(winnerWith('2028-02-29', '2027-02-27')).toBe('Cafe Example 1')
  })

  it('gives the tie to the more recent description, but never settles it', () => {
    const held = [
      row({ id: 1, date: '2026-08-01', description: 'Cafe Example 1' }),
      row({ id: 2, date: '2026-09-01', description: 'Cafe Example 1' }),
      row({ id: 3, date: '2026-10-01', description: 'Cafe Example 2' }),
      row({ id: 4, date: '2026-10-02', description: 'Cafe Example 2' }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'Cafe Example 2', settled: false })
  })

  it('breaks a tie on the date by the higher id, whatever order the rows arrive in', () => {
    const a = row({ id: 7, description: 'Cafe Example 1', categoryId: 1 })
    const b = row({ id: 9, description: 'Cafe Example 2', categoryId: 2 })

    expect(history([a, b], 'Cafe Example').label).toBe('Cafe Example 2')
    expect(history([b, a], 'Cafe Example').label).toBe('Cafe Example 2')
  })

  it('takes the category from the winning description rows, not from the merchant as a whole', () => {
    const held = [
      row({ id: 1, date: '2026-09-01', description: 'Cafe Example 1', categoryId: 4 }),
      row({ id: 2, date: '2026-09-02', description: 'Cafe Example 1', categoryId: 4 }),
      row({ id: 3, date: '2026-09-03', description: 'Cafe Example 1', categoryId: 6 }),
      row({ id: 4, date: '2026-10-01', description: 'Cafe Example 3', categoryId: 8 }),
      row({ id: 5, date: '2026-10-02', description: 'Cafe Example 3', categoryId: 8 }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'Cafe Example 1', categoryId: 4, settled: true })
  })

  it('gives a category tie to the more recent row', () => {
    const held = [row({ id: 1, date: '2026-09-01', categoryId: 4 }), row({ id: 2, date: '2026-10-01', categoryId: 6 })]

    expect(history(held, 'Cafe Example').categoryId).toBe(6)
  })

  it('settles on a lead of 3 to 2 and of 2 to 1, and not on 2 to 2 or 1 to 1', () => {
    const mix = (
      a: number,
      b: number,
    ) => [
      ...Array.from({ length: a }, (_, i) => row({ id: 10 + i, date: '2026-09-01', description: 'Cafe Example 1' })),
      ...Array.from({ length: b }, (_, i) => row({ id: 50 + i, date: '2026-09-02', description: 'Cafe Example 2' })),
    ]

    expect(history(mix(3, 2), 'Cafe Example').settled).toBe(true)
    expect(history(mix(2, 1), 'Cafe Example').settled).toBe(true)
    expect(history(mix(2, 2), 'Cafe Example').settled).toBe(false)
    expect(history(mix(1, 1), 'Cafe Example').settled).toBe(false)
  })

  it('folds runs of spaces inside a description as well as case', () => {
    const held = [
      row({ id: 1, description: 'Cafe   Example 1' }),
      row({ id: 2, description: 'CAFE Example  1 ' }),
      row({ id: 3, description: 'Cafe Example 2' }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'CAFE Example  1', settled: true })
  })

  it('is settled when the history is old but never varies', () => {
    const held = [
      row({ id: 1, date: '2025-09-01', description: 'Cafe Example 1' }),
      row({ id: 2, date: '2026-11-01', description: 'cafe example 1' }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'cafe example 1', sightings: 2, settled: true })
  })

  it('is not settled on old history that varies, when too little of it is recent to vote', () => {
    const held = [
      row({ id: 1, date: '2025-09-01', description: 'Cafe Example 1' }),
      row({ id: 2, date: '2026-11-01', description: 'Cafe Example 2' }),
    ]

    expect(history(held, 'Cafe Example')).toMatchObject({ label: 'Cafe Example 2', settled: false })
  })

  it('is not settled on a single row', () => {
    expect(history([row()], 'Cafe Example')).toMatchObject({ sightings: 1, settled: false })
  })

  it('takes the category from the winner rows that carry one, a tie to the more recent', () => {
    const held = [
      row({ id: 1, date: '2026-09-01', categoryId: null }),
      row({ id: 2, date: '2026-09-02', categoryId: null }),
      row({ id: 3, date: '2026-09-03', categoryId: 7 }),
    ]

    expect(history(held, 'Cafe Example').categoryId).toBe(7)
    expect(history([...held, row({ id: 4, date: '2026-09-04', categoryId: 8 })], 'Cafe Example').categoryId).toBe(8)
    expect(history(held.slice(0, 2), 'Cafe Example').categoryId).toBeNull()
  })

  it('needs the winner at least twice to settle', () => {
    expect(
      history([row({ id: 1 }), row({ id: 2, description: 'Cafe Example 5', date: '2026-10-02' })], 'Cafe Example')
        .settled,
    ).toBe(false)
  })

  it('falls back to the newest row when fewer than two are recent, and does not settle', () => {
    const held = [
      row({ id: 1, date: '2024-01-01', description: 'Cafe Example 8', categoryId: 1 }),
      row({ id: 2, date: '2024-02-01', description: 'Cafe Example 8', categoryId: 1 }),
      row({ id: 3, date: '2026-10-01', description: 'Cafe Example 9', categoryId: 2 }),
    ]

    expect(history(held, 'Cafe Example')).toEqual({
      sightings: 3,
      label: 'Cafe Example 9',
      categoryId: 2,
      settled: false,
    })
  })

  it("reads the window from this device's calendar day when none is given", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 14, 12))
    try {
      const held = [row({ id: 1, date: '2026-10-01' }), row({ id: 2, date: '2026-10-02' })]
      expect(merchantHistory(buildMerchantIndex(held), 'Cafe Example').settled).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('knows nothing of a person with no rows: the index holds only the rows it is given', () => {
    // The dataset the index reads is the signed-in person's own, so another person's habits are never in it.
    const mine = [row({ id: 1, description: 'Cafe Example 1' }), row({ id: 2, description: 'Cafe Example 1' })]

    expect(history([], 'Cafe Example').label).toBeNull()
    expect(history(mine, 'Cafe Example').label).toBe('Cafe Example 1')
  })

  it('ignores cancelled rows, other types, other merchants and a longer name', () => {
    const held = [
      row({ cancelled: true }),
      row({ type: 'income' }),
      row({ description: 'Cafe Elsewhere' }),
      row({ description: 'Cafe Example Two' }),
    ]

    expect(history(held, 'CAFE EXAMPLE')).toEqual({ sightings: 0, label: null, categoryId: null, settled: false })
  })

  it('knows nothing of a payment with no text', () => {
    expect(merchantHistory(buildMerchantIndex([row()], TODAY), null).sightings).toBe(0)
    expect(merchantHistory(buildMerchantIndex([row({ description: '12 34' })], TODAY), '12 34').sightings).toBe(0)
  })
})

const clean: ReviewFacts = {
  amountCents: 1250,
  currency: 'EUR',
  hasMerchant: true,
  categoryId: 3,
  accountId: 1,
  suggestedType: 'expense',
  sightings: MIN_SIGHTINGS,
  settled: true,
  monthEdge: false,
  samePayment: false,
}

describe('reviewReasons', () => {
  it('is empty for a known merchant with nothing in doubt, which is the only case for one tap', () => {
    expect(reviewReasons(clean)).toEqual([])
  })

  it.each<[string, Partial<ReviewFacts>, string]>([
    ['no amount', { amountCents: null }, 'no-amount'],
    ['a zero amount', { amountCents: 0 }, 'zero-amount'],
    ['an investment', { suggestedType: 'investment' }, 'own-money'],
    ['a refund', { suggestedType: 'refund' }, 'refund'],
    ['no merchant', { hasMerchant: false }, 'no-merchant'],
    ['no category', { categoryId: null }, 'no-category'],
    ['no account', { accountId: null }, 'no-account'],
    ['another currency', { currency: 'USD' }, 'foreign'],
    ['a price that is not the usual one of the monthly charge it is named as', { otherPrice: true }, 'other-price'],
    ['own money moved', { suggestedType: null }, 'own-money'],
    ['near month end', { monthEdge: true }, 'month-edge'],
    ['a payment that may be there already', { samePayment: true }, 'same-payment'],
    ['never seen', { sightings: 0, settled: false }, 'new-merchant'],
    ['seen once', { sightings: MIN_SIGHTINGS - 1, settled: false }, 'still-learning'],
    ['a description not settled', { settled: false }, 'mixed-description'],
    ['a wording never accepted', { newShape: true }, 'new-shape'],
    ['an amount re-read', { amountRelearned: true }, 'amount-relearned'],
  ])('asks for a look on %s', (_name, over, reason) => {
    expect(reviewReasons({ ...clean, ...over })).toContain(reason)
  })

  it('does not call a merchant new when there is no merchant to be new', () => {
    expect(reviewReasons({ ...clean, hasMerchant: false, sightings: 0 })).toEqual(['no-merchant'])
    expect(reviewReasons({ ...clean, sightings: 1, settled: false })).toEqual(['still-learning'])
    // A name saved under another spelling says that and nothing else, however many votes it brings.
    for (const sightings of [1, 5]) {
      expect(reviewReasons({ ...clean, sightings, settled: false, otherSpelling: true })).toEqual(['new-spelling'])
    }
    expect(reviewReasons({ ...clean, hasMerchant: false, sightings: 0, otherSpelling: true })).toEqual(['no-merchant'])
  })

  it('treats an unknown currency as euros, like the rest of the capture code', () => {
    expect(reviewReasons({ ...clean, currency: null })).toEqual([])
  })

  it('allows one tap for an expense and income only: an investment, a refund and no type are sent to Review', () => {
    for (const suggestedType of ['expense', 'income', 'refund', 'investment', null] as const) {
      for (const amountCents of [null, 0, 1250]) {
        const reasons = reviewReasons({ ...clean, suggestedType, amountCents })
        const oneTapType = suggestedType === 'expense' || suggestedType === 'income'
        const addable = oneTapType && amountCents !== null && amountCents > 0
        expect(reasons.length === 0, `${suggestedType} ${amountCents}`).toBe(addable)
      }
    }
  })

  it('says only that it may be a refund, however settled the merchant is', () => {
    for (const sightings of [MIN_SIGHTINGS, 40]) {
      expect(reviewReasons({ ...clean, suggestedType: 'refund', sightings })).toEqual(['refund'])
    }
  })

  it('treats the server’s flags as absent until it sends them', () => {
    expect(reviewReasons({ ...clean, newShape: false, amountRelearned: false })).toEqual([])
  })

  it('lists the server’s reasons in order, the amount next to the other amount reasons', () => {
    expect(reviewReasons({ ...clean, amountCents: 0, amountRelearned: true, newShape: true })).toEqual([
      'zero-amount',
      'amount-relearned',
      'new-shape',
    ])
  })

  it('lists every reason, not only the first', () => {
    const reasons = reviewReasons({ ...clean, categoryId: null, monthEdge: true, samePayment: true })
    expect(reasons).toEqual(['no-category', 'month-edge', 'same-payment'])
  })
})

/** Every combination of one value from each list, each as the facts it stands for. */
type Spread = (all: Partial<ReviewFacts>[]) => Partial<ReviewFacts>[]
const each =
  <T>(
    values: readonly T[],
    over: (value: T) => Partial<ReviewFacts>,
  ): Spread =>
  (all) =>
    all.flatMap((facts) => values.map((value) => ({ ...facts, ...over(value) })))
const combine = (spreads: Spread[]) => spreads.reduce((all, spread) => spread(all), [{}] as Partial<ReviewFacts>[])

describe('a merchant saved once', () => {
  const base: ReviewFacts = {
    amountCents: 580,
    currency: 'EUR',
    hasMerchant: true,
    categoryId: 2,
    accountId: 1,
    suggestedType: 'expense',
    sightings: 1,
    settled: false,
    monthEdge: false,
    samePayment: false,
  }

  it('changes only the word for the missing save, never which payments one tap adds', () => {
    const word = (r: string) => (r === 'saved-once' ? 'still-learning' : r)
    const combos = combine([
      each([0, 1, 2, 3], (sightings) => ({ sightings })),
      each([false, true], (settled) => ({ settled })),
      each([false, true], (hasMerchant) => ({ hasMerchant })),
      each([false, true], (otherSpelling) => ({ otherSpelling })),
      each([580, null], (amountCents) => ({ amountCents })),
      each([2, null], (categoryId) => ({ categoryId })),
    ])
    expect(combos).toHaveLength(128)
    for (const over of combos) {
      const facts = { ...base, ...over }
      const before = reviewReasons(facts)
      const after = reviewReasons({ ...facts, savedOnce: true })
      expect(after.map(word), JSON.stringify(over)).toEqual(before)
      expect(after.length === 0).toBe(before.length === 0)
      expect(after.includes('saved-once')).toBe(before.includes('still-learning'))
    }
  })

  it('says one thing about a name that is not settled, whichever it is, and nothing of a shop with a name is "new"', () => {
    const ABOUT_NAME = ['new-merchant', 'still-learning', 'saved-once', 'new-spelling', 'mixed-description']
    const grid = combine([
      each([0, 1, 2], (sightings) => ({ sightings })),
      each([false, true], (settled) => ({ settled })),
      each([false, true], (otherSpelling) => ({ otherSpelling })),
      each([false, true], (savedOnce) => ({ savedOnce })),
      each([false, true], (manyNames) => ({ manyNames })),
    ])
    expect(grid).toHaveLength(48)
    for (const over of grid) {
      const { sightings = 0, settled, otherSpelling } = over
      const said = reviewReasons({ ...base, ...over }).filter((r) => ABOUT_NAME.includes(r))
      const label = JSON.stringify(over)
      // Which payments one tap may add is the rule it was before any of these had words of their own.
      expect(said.length, label).toBe(!otherSpelling && sightings >= MIN_SIGHTINGS && settled ? 0 : 1)
      expect(said.includes('new-merchant'), label).toBe(!otherSpelling && sightings === 0)
    }
  })

  it('names a shop saved once beside another name as mixed, not as still learning', () => {
    expect(reviewReasons({ ...base, manyNames: true })).toEqual(['mixed-description'])
    expect(reviewReasons({ ...base, manyNames: true, savedOnce: true })).toEqual(['saved-once'])
    expect(reviewReasons({ ...base, sightings: 2, settled: true, manyNames: true })).toEqual([])
  })

  it('is new with no save, even when a caller says saved once', () => {
    expect(reviewReasons({ ...base, sightings: 0, savedOnce: true })).toEqual(['new-merchant'])
    expect(reviewReasons({ ...base, sightings: 1, savedOnce: true })).toEqual(['saved-once'])
    expect(reviewReasons({ ...base, sightings: 1 })).toEqual(['still-learning'])
  })
})
