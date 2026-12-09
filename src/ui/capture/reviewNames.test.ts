import { describe, expect, it } from 'vitest'
import type { SavedName } from '#src/domain/capture/savedNames.ts'
import type { SeriesFit, SeriesHint } from '#src/domain/capture/seriesMatch.ts'
import type { Suggestion } from '#src/domain/capture/suggestion.ts'
import { makeReviewModel } from '#src/testing/reviewKit.ts'
import { NAMES_SHOWN, namesToOffer, namesUsedNote } from './reviewNames'

// Categories: 1 Eating out, 2 Groceries, 3 Old category (no longer in use).
const model = makeReviewModel()

const name = (
  description: string,
  categoryId: number | null = 1,
  exact = true,
): SavedName => ({ description, categoryId, exact })

const withNames = (
  shown: SavedName[],
  total = shown.length,
): Suggestion => ({
  description: shown[0]?.description ?? null,
  categoryId: shown[0]?.categoryId ?? null,
  type: 'expense',
  accountId: 1,
  amountCents: 1250,
  sightings: total,
  settled: false,
  reasons: [],
  ...(total > 0 ? { names: { shown, total } } : {}),
})

const fit = (over: Partial<SeriesFit> = {}): SeriesFit => ({
  seriesKey: 'photo vault|1|2|expense',
  description: 'Photo Vault',
  accountId: 1,
  categoryId: 2,
  type: 'expense',
  amountCents: 349,
  usualDate: '2026-11-05',
  daysFromUsual: 0,
  ...over,
})
const monthly: SeriesHint = { kind: 'series', series: fit() }

describe('the names the form offers', () => {
  it('offers nothing with no name, one name, or no suggestion at all', () => {
    expect(namesToOffer(null, null, model)).toBeNull()
    expect(namesToOffer(undefined, null, model)).toBeNull()
    expect(namesToOffer(withNames([]), null, model)).toBeNull()
    expect(namesToOffer(withNames([name('Lunch')]), null, model)).toBeNull()
  })

  it('offers two names in the list’s order, each with its category', () => {
    expect(namesToOffer(withNames([name('Shop lunch', 1), name('Shop groceries', 2, false)]), null, model)).toEqual({
      options: [
        { description: 'Shop lunch', categoryId: 1, detail: 'Eating out' },
        { description: 'Shop groceries', categoryId: 2, detail: 'Groceries' },
      ],
      more: 0,
    })
  })

  it(`shows ${NAMES_SHOWN} of six and counts the rest, also the ones the list did not send`, () => {
    const six = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => name(n))
    const offered = namesToOffer(withNames(six), null, model)
    expect(offered?.options.map((o) => o.description)).toEqual(['A', 'B', 'C', 'D'])
    expect(offered?.more).toBe(2)
    expect(namesToOffer(withNames(six, 9), null, model)?.more).toBe(5)
  })

  it('puts the monthly charge the payment fits first, saying when it is due', () => {
    const offered = namesToOffer(withNames([name('Music Box')]), monthly, model)
    expect(offered).toEqual({
      options: [
        { description: 'Photo Vault', categoryId: 2, detail: 'Monthly, due 5 Nov' },
        { description: 'Music Box', categoryId: 1, detail: 'Eating out' },
      ],
      more: 0,
    })
    for (const hint of [
      { kind: 'renamed', series: fit(), votedDescription: 'Music Box' },
      { kind: 'moved', series: fit(), pushAccountId: 2 },
    ] as SeriesHint[]) {
      expect(namesToOffer(withNames([name('Music Box')]), hint, model)?.options[0]?.description).toBe('Photo Vault')
    }
  })

  it('lists a name that is the monthly charge once, as the monthly charge', () => {
    const offered = namesToOffer(withNames([name('photo vault'), name('Music Box')]), monthly, model)
    expect(offered?.options.map((o) => `${o.description} / ${o.detail}`)).toEqual([
      'Photo Vault / Monthly, due 5 Nov',
      'Music Box / Eating out',
    ])
    expect(offered?.more).toBe(0)
    // The charge and its own name alone are one thing to pick, so nothing is offered.
    expect(namesToOffer(withNames([name('Photo Vault')]), monthly, model)).toBeNull()
  })

  it('counts the monthly charge among the four shown', () => {
    const five = ['A', 'B', 'C', 'D', 'E'].map((n) => name(n))
    const offered = namesToOffer(withNames(five), monthly, model)
    expect(offered?.options.map((o) => o.description)).toEqual(['Photo Vault', 'A', 'B', 'C'])
    expect(offered?.more).toBe(2)
  })

  it('offers a name whose category is gone or was never set as the name alone', () => {
    const offered = namesToOffer(withNames([name('Lunch', 3), name('Dinner', null), name('Gift', 99)]), null, model)
    expect(offered?.options).toEqual([
      { description: 'Lunch', categoryId: null, detail: '' },
      { description: 'Dinner', categoryId: null, detail: '' },
      { description: 'Gift', categoryId: null, detail: '' },
    ])
  })

  it('leaves a payment two series fit to its own question', () => {
    const two: SeriesHint = { kind: 'choose', series: [fit(), fit({ description: 'Cloud Box' })] }
    expect(namesToOffer(withNames([name('A'), name('B')]), two, model)).toBeNull()
  })
})

describe('the row’s count of names', () => {
  it('counts from two up, by the list’s total', () => {
    expect(namesUsedNote(null)).toBeNull()
    expect(namesUsedNote(withNames([name('A')]))).toBeNull()
    expect(namesUsedNote(withNames([name('A'), name('B')]))).toBe('2 names used before')
    expect(namesUsedNote(withNames([name('A'), name('B')], 7))).toBe('7 names used before')
  })
})
