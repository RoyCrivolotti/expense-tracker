import { describe, expect, it } from 'vitest'
import { ANY_AMOUNT } from './merchants'
import { MAX_SAVED_NAMES, savedNames } from './savedNames'
import type { MerchantRow } from './suggestion'

const row = (
  description: string,
  lastSeen: string,
  over: Partial<MerchantRow> = {},
): MerchantRow => ({ amountCents: ANY_AMOUNT, description, categoryId: 1, votes: 1, lastSeen, ...over })

const namesOf = (found: ReturnType<typeof savedNames>) => found?.shown.map((n) => n.description)

describe('savedNames', () => {
  it('is nothing when nothing was saved', () => {
    expect(savedNames([], [], null)).toBeNull()
    // A row at a price alone is no save: every save votes at any price.
    expect(savedNames([row('Lunch', '2026-11-01', { amountCents: 1250 })], [], null)).toBeNull()
  })

  it('is the one name with its category, saved for this exact text', () => {
    expect(savedNames([row('Lunch', '2026-11-01', { categoryId: 4 })], [], 'Lunch')).toEqual({
      shown: [{ description: 'Lunch', categoryId: 4, exact: true }],
      total: 1,
    })
  })

  it('leads with the suggested name, then this text’s names, then other spellings’, each most recent first', () => {
    const own = [row('Lunch', '2026-11-01'), row('Dinner', '2026-11-20'), row('Snack', '2026-11-10')]
    const elsewhere = [row('Groceries', '2026-11-25'), row('Brunch', '2026-11-28')]
    expect(namesOf(savedNames(own, elsewhere, 'Lunch'))).toEqual(['Lunch', 'Dinner', 'Snack', 'Brunch', 'Groceries'])
    expect(namesOf(savedNames(own, elsewhere, null))).toEqual(['Dinner', 'Snack', 'Lunch', 'Brunch', 'Groceries'])
    // A suggested name from another spelling still leads.
    expect(namesOf(savedNames([], elsewhere, 'Groceries'))).toEqual(['Groceries', 'Brunch'])
  })

  it('says which names were saved for this exact text', () => {
    const found = savedNames(
      [row('Lunch', '2026-11-01')],
      [row('Dinner', '2026-11-02'), row('LUNCH', '2026-11-03')],
      null,
    )
    expect(found?.shown).toEqual([
      // Saved under both: it counts as this text's own, in its latest spelling.
      { description: 'LUNCH', categoryId: 1, exact: true },
      { description: 'Dinner', categoryId: 1, exact: false },
    ])
  })

  it('counts spellings that fold alike once, with the latest spelling and its category', () => {
    const rows = [
      row('café lunch', '2026-11-01', { categoryId: 2 }),
      row('Cafe Lunch', '2026-11-09', { categoryId: 3 }),
      row('Cafe lunch', '2026-11-05', { amountCents: 1250, categoryId: 9 }),
    ]
    expect(savedNames(rows, [], null)).toEqual({
      shown: [{ description: 'Cafe Lunch', categoryId: 3, exact: true }],
      total: 1,
    })
  })

  it('shows the first few of many and counts them all', () => {
    const many = Array.from({ length: MAX_SAVED_NAMES + 3 }, (_, i) => row(`Name ${i}`, `2026-11-${10 + i}`))
    const found = savedNames(many, [], null)
    expect(found?.total).toBe(MAX_SAVED_NAMES + 3)
    expect(found?.shown).toHaveLength(MAX_SAVED_NAMES)
    expect(found?.shown[0]?.description).toBe(`Name ${MAX_SAVED_NAMES + 2}`)
  })

  it('orders names used at the same moment by name, so the list never shuffles', () => {
    const tie = [row('Beta', '2026-11-01'), row('Alpha', '2026-11-01')]
    expect(namesOf(savedNames(tie, [], null))).toEqual(['Alpha', 'Beta'])
    expect(namesOf(savedNames([...tie].reverse(), [], null))).toEqual(['Alpha', 'Beta'])
  })
})
