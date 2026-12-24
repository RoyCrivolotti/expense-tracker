import { describe, expect, it } from 'vitest'
import { EU_MONEY_FORMAT, resolveMoneyFormat, type MoneyFormat } from '#src/engine/index.ts'
import { formatMoneyAxis, formatMoneyShort, formatSignedMoneyShort } from './chartTheme'

describe('formatMoneyAxis', () => {
  it('adds decimals until neighbouring ticks read differently', () => {
    // Ticks 20k apart around a million: one decimal would print 1.0M five times.
    expect(formatMoneyAxis(1_020_000_00, EU_MONEY_FORMAT, 20_000_00)).toBe('1,02M €')
    expect(formatMoneyAxis(1_000_000_00, EU_MONEY_FORMAT, 2_000_000_00)).toBe('1,0M €')
    expect(formatMoneyAxis(117_500_00, EU_MONEY_FORMAT, 500_00)).toBe('117,5k €')
    expect(formatMoneyAxis(340_000_00, EU_MONEY_FORMAT, 100_000_00)).toBe('340k €')
  })

  it('never goes past three decimals, and still handles infinity', () => {
    expect(formatMoneyAxis(1_000_100_00, EU_MONEY_FORMAT, 1_00)).toBe('1,000M €')
    expect(formatMoneyAxis(Infinity, EU_MONEY_FORMAT, 1)).toBe('∞ €')
  })
})

describe('formatMoneyShort', () => {
  it('uses the decimal mark of the money format, so 8,20M sits beside 8.195.020 € and not 8.20M, which there reads as thousands', () => {
    expect(formatMoneyShort(8_200_000_00, EU_MONEY_FORMAT)).toBe('8,20M €')
    expect(formatMoneyShort(8_200_000_00, { ...EU_MONEY_FORMAT, locale: 'en-US', decimalSeparator: '.' })).toBe(
      '8.20M €',
    )
  })

  it('rolls thousands that round up into the next unit instead of printing 1000k', () => {
    expect(formatMoneyShort(999_600_00, EU_MONEY_FORMAT)).toBe('1,00M €')
    expect(formatMoneyShort(999_400_00, EU_MONEY_FORMAT)).toBe('999k €')
    expect(formatMoneyShort(-999_600_00, EU_MONEY_FORMAT)).toBe('-1,00M €')
  })

  it('compacts millions and thousands', () => {
    expect(formatMoneyShort(1_200_000_00, EU_MONEY_FORMAT)).toBe('1,20M €')
    expect(formatMoneyShort(340_000_00, EU_MONEY_FORMAT)).toBe('340k €')
  })

  it('falls back to the full format below a thousand', () => {
    expect(formatMoneyShort(45_00, EU_MONEY_FORMAT)).toBe('45,00 €')
  })

  it('defers to formatCents for an infinite amount', () => {
    // Infinity clears the millions threshold, so the compact branch used to claim
    // "InfinityM". fireNumber returns Infinity for a zero withdrawal rate on purpose.
    expect(formatMoneyShort(Infinity, EU_MONEY_FORMAT)).toBe('∞ €')
    expect(formatMoneyShort(NaN, EU_MONEY_FORMAT)).toBe('—')
  })

  it('keeps the sign in front of an infinite amount', () => {
    expect(formatSignedMoneyShort(Infinity, EU_MONEY_FORMAT)).toBe('+∞ €')
  })
})

describe('what a short amount says under a million', () => {
  it('is in full with its cents under a thousand, and whole thousands from there, rounded to the nearest', () => {
    const edges: [number, string][] = [
      [0, '0,00 €'],
      [5, '0,05 €'],
      [999_49, '999,49 €'],
      [999_99, '999,99 €'],
      [1_000_00, '1k €'],
      [1_499_99, '1k €'],
      [1_500_00, '2k €'],
      [340_499_99, '340k €'],
      [340_500_00, '341k €'],
      [999_499_99, '999k €'],
    ]
    for (const [cents, text] of edges) {
      expect(formatMoneyShort(cents, EU_MONEY_FORMAT), String(cents)).toBe(text)
      expect(formatMoneyShort(-cents, EU_MONEY_FORMAT), String(-cents)).toBe(cents === 0 ? text : `-${text}`)
    }
  })
})

describe('what a short amount says in millions', () => {
  // Whole units, each side of a rounding edge, and how each reads with a point for the decimal mark.
  const edges: [number, string][] = [
    [999_499, '999k'],
    [999_500, '1.00M'],
    [1_004_999, '1.00M'],
    // 1.005 is held as slightly less, so rounding it as a float would leave it at 1.00.
    [1_005_000, '1.01M'],
    [1_040_000, '1.04M'],
    [1_049_999, '1.05M'],
    [9_994_999, '9.99M'],
    [9_995_000, '10.00M'],
    [10_400_000, '10.40M'],
  ]
  const formats = [
    ['EUR', 'de-DE', (n: string) => `${n} €`],
    ['USD', 'en-US', (n: string) => `$${n}`],
    ['GBP', 'en-GB', (n: string) => `£${n}`],
    ['EUR', 'fr-FR', (n: string) => `${n} €`],
  ] as const

  it.each(formats)('rounds to the nearest 10,000 at every edge, either sign (%s, %s)', (code, locale, written) => {
    const format = resolveMoneyFormat(code, locale)
    for (const [units, text] of edges) {
      const expected = written(text.replace('.', format.decimalSeparator))
      expect(formatMoneyShort(units * 100, format)).toBe(expected)
      expect(formatMoneyShort(-units * 100, format)).toBe(`-${expected}`)
      expect(formatSignedMoneyShort(-units * 100, format)).toBe(`−${expected}`)
    }
  })

  it('never reads the same for two amounts more than 10,000 apart', () => {
    for (let units = 985_000; units < 12_000_000; units += 4_999) {
      for (const apart of [10_001, 40_000]) {
        const texts = [units, units + apart].map((u) => formatMoneyShort(u * 100, EU_MONEY_FORMAT))
        expect(texts[0]).not.toBe(texts[1])
      }
    }
  })

  it('writes an axis tick at an edge as it rounds, and rolls thousands into millions too', () => {
    expect(formatMoneyAxis(1_005_000_00, EU_MONEY_FORMAT, 10_000_00)).toBe('1,01M €')
    expect(formatMoneyAxis(999_999_00, EU_MONEY_FORMAT, 200_000_00)).toBe('1,0M €')
  })
})

describe('negative amounts', () => {
  // The Composition chart plots the mortgage below zero, so its lowest tick is negative. In full
  // ("-5.000.000,00 €") it was wider than the axis' margin and lost the start of its label.
  it('compact by size, with the minus in front', () => {
    expect(formatMoneyShort(-5_000_000_00, EU_MONEY_FORMAT)).toBe('-5,00M €')
    expect(formatMoneyShort(-340_000_00, EU_MONEY_FORMAT)).toBe('-340k €')
    expect(formatMoneyAxis(-1_020_000_00, EU_MONEY_FORMAT, 20_000_00)).toBe('-1,02M €')
    expect(formatMoneyAxis(-117_500_00, EU_MONEY_FORMAT, 500_00)).toBe('-117,5k €')
  })

  it('keeps small negatives, zero and negative infinity as they were', () => {
    expect(formatMoneyShort(-45_00, EU_MONEY_FORMAT)).toBe('-45,00 €')
    expect(formatMoneyAxis(-45_00, EU_MONEY_FORMAT, 10_00)).toBe('-45,00 €')
    expect(formatMoneyShort(0, EU_MONEY_FORMAT)).toBe('0,00 €')
    expect(formatMoneyShort(-Infinity, EU_MONEY_FORMAT)).toBe('-∞ €')
  })

  it('puts the minus before a prefix symbol, as formatCents does', () => {
    const usd: MoneyFormat = { ...EU_MONEY_FORMAT, symbol: '$', symbolPosition: 'prefix', decimalSeparator: '.' }
    expect(formatMoneyShort(-5_000_000_00, usd)).toBe('-$5.00M')
    expect(formatMoneyShort(5_000_000_00, usd)).toBe('$5.00M')
  })

  it('leaves the signed form alone, which already took the absolute value', () => {
    expect(formatSignedMoneyShort(-5_000_000_00, EU_MONEY_FORMAT)).toBe('−5,00M €')
    expect(formatSignedMoneyShort(5_000_000_00, EU_MONEY_FORMAT)).toBe('+5,00M €')
  })
})
