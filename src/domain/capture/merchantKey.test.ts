import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../engine/rng'
import { bankMerchantName, merchantKey } from './merchantKey'
import { foldTitle } from './text'

describe('merchantKey', () => {
  it('folds case and accents and drops the words that hold a digit', () => {
    expect(merchantKey('CAFÉ EXAMPLE 0042')).toBe('cafe example')
    expect(merchantKey('  Shop   No7 North ')).toBe('shop north')
  })

  it('is empty when nothing readable is left', () => {
    expect(merchantKey('0042 7')).toBe('')
    expect(merchantKey('12,50 *0042 10/11 50%')).toBe('')
    expect(merchantKey('')).toBe('')
  })

  it('keeps the words with a letter when every word holds a digit', () => {
    expect(merchantKey('9FLOWERS')).toBe('9flowers')
    expect(merchantKey('9FLOWERS 0042')).toBe('9flowers')
    expect(merchantKey('4Café 24H 7')).toBe('4cafe 24h')
    // A terminal's code is all the bank wrote, so it is the name: the same code again is the same terminal.
    expect(merchantKey('TPV12345')).toBe('tpv12345')
  })

  it('never changes a key that was not empty: those are the keys names are stored under', () => {
    const before = (text: string) =>
      foldTitle(text)
        .split(' ')
        .filter((word) => word !== '' && !/\d/.test(word))
        .join(' ')
    const rand = mulberry32(11)
    const words = ['CAFÉ', 'Norte', '0042', '9FLOWERS', 'TPV12', 'No7', '?', '*', 'S.L.', '7', 'PAYCO*SHOP', '24h', '—']
    let kept = 0
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: Math.floor(rand() * 5) }, () => words[Math.floor(rand() * words.length)]).join(
        ' ',
      )
      if (before(text) === '') continue
      kept++
      expect(merchantKey(text), text).toBe(before(text))
    }
    expect(kept).toBeGreaterThan(1500)
  })
})

describe('bankMerchantName', () => {
  it('drops the words that hold a digit and keeps the bank spelling', () => {
    expect(bankMerchantName('CAFE EXAMPLE 0042')).toBe('CAFE EXAMPLE')
    expect(bankMerchantName('Shop No7 North')).toBe('Shop North')
  })

  it('keeps the words with a letter when every word holds a digit', () => {
    expect(bankMerchantName('9FLOWERS')).toBe('9FLOWERS')
    expect(bankMerchantName('9FLOWERS 0042')).toBe('9FLOWERS')
  })

  it('keeps the bank text when no word has a letter, and is empty for nothing', () => {
    expect(bankMerchantName('0042 7')).toBe('0042 7')
    expect(bankMerchantName('')).toBe('')
  })
})
