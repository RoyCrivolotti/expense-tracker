import { describe, expect, it } from 'vitest'
import { correctionChanges, sameSaved, type SavedPayment } from './corrections'
import { ANY_AMOUNT, type SavedForMerchant } from './merchants'

const AT = '2026-05-04T09:30:00.000Z'

const row = (over: Partial<SavedForMerchant> = {}): SavedForMerchant => ({
  description: 'Corner Bakery',
  amountCents: 1240,
  type: 'expense',
  accountId: 3,
  categoryId: 8,
  ...over,
})

const payment = (
  over: Partial<SavedForMerchant> = {},
  merchantRaw = 'CORNER BAKERY 0042',
): SavedPayment => ({ txnId: 17, merchantRaw, decidedAt: AT, row: row(over) })

const change = (
  by: -1 | 0 | 1,
  amountCents: number,
  over: Partial<SavedForMerchant> = {},
) => {
  const { description, type, accountId, categoryId } = row(over)
  return { key: 'corner bakery', amountCents, description, categoryId, type, accountId, by, at: AT }
}

describe('correctionChanges', () => {
  it('moves both votes to a new name, at any price and at the price', () => {
    expect(correctionChanges(payment(), row({ description: 'Bread' }))).toEqual([
      change(-1, ANY_AMOUNT),
      change(-1, 1240),
      change(1, ANY_AMOUNT, { description: 'Bread' }),
      change(1, 1240, { description: 'Bread' }),
    ])
  })

  it('moves only the price vote when the amount changes, whatever its sign', () => {
    expect(correctionChanges(payment(), row({ amountCents: -1390 }))).toEqual([change(-1, 1240), change(1, 1390)])
  })

  it('keeps the votes and changes what they were saved with when only the category, type or account change', () => {
    const after = row({ categoryId: 2, type: 'refund', accountId: 9 })
    expect(correctionChanges(payment(), after)).toEqual([
      change(0, ANY_AMOUNT, { categoryId: 2, type: 'refund', accountId: 9 }),
      change(0, 1240, { categoryId: 2, type: 'refund', accountId: 9 }),
    ])
  })

  it('treats a category taken away like any other category', () => {
    expect(correctionChanges(payment(), row({ categoryId: null }))).toEqual([
      change(0, ANY_AMOUNT, { categoryId: null }),
      change(0, 1240, { categoryId: null }),
    ])
  })

  it('takes both votes back when the row is deleted', () => {
    expect(correctionChanges(payment(), null)).toEqual([change(-1, ANY_AMOUNT), change(-1, 1240)])
  })

  it('changes nothing for an edit that touches nothing a vote holds, or only the spaces around the name', () => {
    expect(correctionChanges(payment(), row())).toEqual([])
    expect(correctionChanges(payment(), row({ description: '  Corner Bakery ' }))).toEqual([])
  })

  it('moves a vote to a name that differs only in case, which is saved as typed', () => {
    expect(
      correctionChanges(payment(), row({ description: 'corner bakery' })).map((c) => [c.by, c.description]),
    ).toEqual([
      [-1, 'Corner Bakery'],
      [-1, 'Corner Bakery'],
      [1, 'corner bakery'],
      [1, 'corner bakery'],
    ])
  })

  it('casts the votes a decision would have cast: none at the price for a zero amount', () => {
    expect(correctionChanges(payment({ amountCents: 0 }), row({ amountCents: 0, description: 'Bread' }))).toEqual([
      change(-1, ANY_AMOUNT),
      change(1, ANY_AMOUNT, { description: 'Bread' }),
    ])
  })

  it('takes back what was cast and casts nothing for a name memory cannot hold, empty or too long', () => {
    expect(correctionChanges(payment(), row({ description: '   ' }))).toEqual([
      change(-1, ANY_AMOUNT),
      change(-1, 1240),
    ])
    expect(correctionChanges(payment(), row({ description: 'x'.repeat(201) }))).toHaveLength(2)
    expect(correctionChanges(payment({ description: '' }), row({ description: 'Bread' }))).toEqual([
      change(1, ANY_AMOUNT, { description: 'Bread' }),
      change(1, 1240, { description: 'Bread' }),
    ])
  })

  it('changes nothing when the bank text was never a merchant', () => {
    const whole = payment({}, 'Card payment of 12,40 EUR at CORNER BAKERY')
    expect(correctionChanges(whole, row({ description: 'Bread' }))).toEqual([])
    expect(correctionChanges(whole, null)).toEqual([])
  })

  it('carries when the payment was decided, not when it was corrected', () => {
    for (const c of correctionChanges(payment(), row({ description: 'Bread', amountCents: 990 }))) {
      expect(c.at).toBe(AT)
    }
  })
})

describe('sameSaved', () => {
  it('compares every field a vote is cast from', () => {
    expect(sameSaved(row(), row())).toBe(true)
    for (const over of [
      { description: 'Bread' },
      { amountCents: 1 },
      { type: 'income' },
      { accountId: 4 },
      { categoryId: null },
    ] satisfies Array<Partial<SavedForMerchant>>) {
      expect(sameSaved(row(), row(over))).toBe(false)
    }
  })
})
