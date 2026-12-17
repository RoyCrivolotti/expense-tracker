import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../engine/rng'
import { ANY_AMOUNT, MAX_MERCHANT_DESCRIPTION, merchantKeyOf, merchantVotes, shopKeyOf } from './merchants'

const saved = { amountCents: 1250, type: 'expense', accountId: 3, description: '  Coffee  ', categoryId: 7 }

describe('merchantKeyOf', () => {
  it('folds a merchant the way the phone folds its own history', () => {
    expect(merchantKeyOf('CAFÉ  Example 0042')).toBe('cafe example')
  })

  it('learns nothing from a whole push, which shows the amount with its marker', () => {
    expect(merchantKeyOf('Has pagado 12,50 EUR en Example Cafe')).toBeNull()
    expect(merchantKeyOf('Paid €12.50 at Example Cafe')).toBeNull()
  })

  it('learns a body whose amount sat in the title, which shows no marker', () => {
    expect(merchantKeyOf('Example Cafe Madrid')).toBe('example cafe madrid')
  })

  it('is a name whose every word holds a digit, and never an amount with its marker', () => {
    expect(merchantKeyOf('9FLOWERS')).toBe('9flowers')
    expect(merchantKeyOf('50EUR')).toBeNull()
    expect(merchantKeyOf('9FLOWERS 50EUR')).toBeNull()
  })

  it('learns nothing with no text, nothing left after the fold, or a key longer than 80 characters', () => {
    expect(merchantKeyOf(null)).toBeNull()
    expect(merchantKeyOf('0042 1234')).toBeNull()
    expect(merchantKeyOf('*0042')).toBeNull()
    expect(merchantKeyOf('word '.repeat(16))).toHaveLength(79)
    expect(merchantKeyOf('word '.repeat(17))).toBeNull()
  })
})

describe('shopKeyOf', () => {
  const shop = (bankText: string) => shopKeyOf(merchantKeyOf(bankText)!)

  it('joins the ways one shop reaches the bank: a payment company’s mark, a web address, a word said twice', () => {
    for (const text of ['BAKERY NORTE', 'PAYCO*BAKERY NORTE', 'PAYCO *BAKERY NORTE 0042', 'WWW.BAKERY NORTE']) {
      expect(shop(text), text).toBe('bakery norte')
    }
    expect(shop('BAKERY BAKERY NORTE')).toBe('bakery norte')
    expect(shop('SP * WWW.BAKERY NORTE NORTE')).toBe('bakery norte')
  })

  it('keeps shops that only start alike apart, and ones that differ by a letter', () => {
    const keys = ['BAKERY NORTE', 'BAKERY SUR', 'BAKERY', 'BAKERY NORTES', 'NORTE BAKERY'].map(shop)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('leaves a plain name as it is, and a word repeated further on', () => {
    expect(shopKeyOf('corner market')).toBe('corner market')
    expect(shopKeyOf('rio bar rio')).toBe('rio bar rio')
    expect(shopKeyOf('wwwhouse')).toBe('wwwhouse')
  })

  it('takes a mark before a star to be two letters or more, so a star inside a name stays', () => {
    expect(shopKeyOf('e*shop')).toBe('e*shop')
    expect(shopKeyOf('a *shop')).toBe('a *shop')
    expect(shopKeyOf('sp*shop')).toBe('shop')
    expect(shopKeyOf('payco*e*shop')).toBe('e*shop')
  })

  it('joins two companies that write the same generic word after their star: the known cost of the rule', () => {
    expect(shop('RIDECO *TRIP')).toBe(shop('CABCO *TRIP'))
  })

  it('is the key itself when nothing would be left', () => {
    expect(shopKeyOf('payco*')).toBe('payco*')
    expect(shopKeyOf('www.')).toBe('www.')
  })

  it('is settled in one pass and never empty, over generated keys', () => {
    const rand = mulberry32(7)
    const parts = ['payco', 'sp', '*', ' ', ' ', 'www.', 'bakery', 'norte', 'bakery', '*', 'x']
    for (let i = 0; i < 2000; i++) {
      const key = Array.from({ length: 1 + Math.floor(rand() * 7) }, () => parts[Math.floor(rand() * parts.length)])
        .join('')
        .trim()
      if (key === '') continue
      const once = shopKeyOf(key)
      expect(once.length, key).toBeGreaterThan(0)
      expect(shopKeyOf(once), key).toBe(once)
    }
  })
})

describe('merchantVotes', () => {
  it('votes once at any price and once at the saved price, with the description trimmed', () => {
    const common = { key: 'example cafe', description: 'Coffee', categoryId: 7, type: 'expense', accountId: 3 }
    expect(merchantVotes('Example Cafe', saved)).toEqual([
      { ...common, amountCents: ANY_AMOUNT },
      { ...common, amountCents: 1250 },
    ])
  })

  it('votes at the price without its sign', () => {
    expect(merchantVotes('Example Cafe', { ...saved, amountCents: -1250 }).map((v) => v.amountCents)).toEqual([
      ANY_AMOUNT,
      1250,
    ])
  })

  it('votes only at any price for a row of no amount', () => {
    expect(merchantVotes('Example Cafe', { ...saved, amountCents: 0 }).map((v) => v.amountCents)).toEqual([ANY_AMOUNT])
  })

  it('casts no vote for text that is not a merchant, or a description that is blank or too long to keep', () => {
    expect(merchantVotes('Has pagado 12,50 EUR en Example Cafe', saved)).toEqual([])
    expect(merchantVotes('Example Cafe', { ...saved, description: '   ' })).toEqual([])
    expect(merchantVotes('Example Cafe', { ...saved, description: 'x'.repeat(MAX_MERCHANT_DESCRIPTION + 1) })).toEqual(
      [],
    )
    expect(merchantVotes('Example Cafe', { ...saved, description: 'x'.repeat(MAX_MERCHANT_DESCRIPTION) })).toHaveLength(
      2,
    )
  })
})
