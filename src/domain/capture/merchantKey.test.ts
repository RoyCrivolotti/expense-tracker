import { describe, expect, it } from 'vitest'
import { bankMerchantName, merchantKey } from './merchantKey'

describe('merchantKey', () => {
  it('folds case and accents and drops the words that hold a digit', () => {
    expect(merchantKey('CAFÉ EXAMPLE 0042')).toBe('cafe example')
    expect(merchantKey('  Shop   No7 North ')).toBe('shop north')
  })

  it('is empty when nothing readable is left', () => {
    expect(merchantKey('0042 7')).toBe('')
    expect(merchantKey('')).toBe('')
  })
})

describe('bankMerchantName', () => {
  it('drops the words that hold a digit and keeps the bank spelling', () => {
    expect(bankMerchantName('CAFE EXAMPLE 0042')).toBe('CAFE EXAMPLE')
    expect(bankMerchantName('Shop No7 North')).toBe('Shop North')
  })

  it('keeps the bank text when every word holds a digit, and is empty for nothing', () => {
    expect(bankMerchantName('0042 7B')).toBe('0042 7B')
    expect(bankMerchantName('')).toBe('')
  })
})
