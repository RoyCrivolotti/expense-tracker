import { describe, expect, it } from 'vitest'
import { EU_MONEY_FORMAT } from '#src/engine/money.ts'
import { innerSize, yAt } from '#src/ui/charts/chartLayout.ts'
import { buildTrendModel, type TrendPoint } from './trendChartModel'
import { AXIS_LABEL_HEIGHT, coveredTicks, trendExtremes, trendMarks, trendRules } from './trendExtremes'

const euros = (cents: number) => `${Math.round(cents / 100)} €`
/** Months from January 2026 with these amounts spent, in euros. */
const months = (...spent: number[]): TrendPoint[] =>
  spent.map((s, i) => ({
    month: `2026-${String(i + 1).padStart(2, '0')}`,
    spendCents: s * 100,
    unpaidCents: 0,
    incomeCents: 0,
  }))
const OVER = '2027-01'

describe('trendExtremes', () => {
  it('finds the highest and the lowest month by spending, whatever the income', () => {
    const points = months(1480, 1120, 1940, 1505).map((p, i) => ({ ...p, incomeCents: [0, 900_000, 0, 1][i]! }))
    const found = trendExtremes(points, OVER, euros)

    expect([found?.high.month, found?.low.month]).toEqual(['2026-03', '2026-02'])
  })

  it('takes the most recent of months that spent the same', () => {
    const found = trendExtremes(months(1940, 1120, 1940, 1120, 1500), OVER, euros)

    expect([found?.high.month, found?.low.month]).toEqual(['2026-03', '2026-04'])
  })

  it('never takes a month that is not over as the lowest, and does take it as the highest', () => {
    const low = trendExtremes(months(1480, 1120, 1940, 300), '2026-04', euros)
    expect([low?.high.month, low?.low.month]).toEqual(['2026-03', '2026-02'])
    // The same months once April is over.
    expect(trendExtremes(months(1480, 1120, 1940, 300), '2026-05', euros)?.low.month).toBe('2026-04')
    // A month after the open one, with a payment already booked to it, is no more finished.
    expect(trendExtremes(months(1480, 1120, 1940, 300, 40), '2026-04', euros)?.low.month).toBe('2026-02')

    expect(trendExtremes(months(1480, 1120, 1300, 2500), '2026-04', euros)?.high.month).toBe('2026-04')
  })

  it('knows when a month not over is below the low, which is then only that of the finished months', () => {
    const ofFinished = (
      openMonth: string,
      ...spent: number[]
    ) => trendExtremes(months(...spent), openMonth, euros)?.ofFinished

    expect(ofFinished('2026-04', 1480, 1120, 1940, 300)).toBe(true)
    expect(ofFinished('2026-04', 1480, 1120, 1940, 1700)).toBe(false)
    expect(ofFinished('2026-04', 1480, 1120, 1940, 1120)).toBe(false)
    // The month under way is the highest: with others finished, with one, and with a payment booked to the month after.
    expect(ofFinished('2026-04', 1480, 1120, 1300, 2500)).toBe(false)
    expect(ofFinished('2026-02', 1480, 2500)).toBe(false)
    expect(ofFinished('2026-02', 1480, 2500, 40)).toBe(true)
    expect(ofFinished(OVER, 1480, 1120, 1940, 300)).toBe(false)
  })

  it('counts a finished month with nothing spent as the lowest', () => {
    expect(trendExtremes(months(1480, 0, 1300), OVER, euros)?.low.month).toBe('2026-02')
  })

  it.each([
    ['no month', [], OVER],
    ['one month', [1480], OVER],
    ['a finished month and a smaller one under way', [1480, 300], '2026-02'],
    ['only months not over', [1480, 300], '2026-01'],
    ['the same amount every month', [1480, 1480, 1480], OVER],
    ['amounts that read the same on the axis', [1480.1, 1480.4, 1479.8], OVER],
  ])('marks nothing with %s', (_case, spent, openMonth) => {
    expect(trendExtremes(months(...spent), openMonth, euros)).toBeNull()
  })

  it('marks two months that differ, the smallest set there is to mark', () => {
    expect(trendExtremes(months(1480, 1481), OVER, euros)).not.toBeNull()
  })
})

describe('trendRules', () => {
  const innerH = innerSize().h
  const rulesFor = (
    high: number,
    low: number,
    max: number,
    average = (high + low) / 2,
  ) =>
    trendRules(
      trendExtremes(months(low, high), OVER, euros)!,
      { maxVal: max * 100, avgSpendCents: average * 100 },
      innerH,
      euros,
    )

  it('puts each rule at the top of its month and its figure beside it', () => {
    const [high, low] = rulesFor(1940, 1120, 4000)

    expect(high).toEqual({ which: 'high', cents: 194_000, y: yAt(1940, 4000, innerH), labelY: high.y })
    expect(low).toEqual({ which: 'low', cents: 112_000, y: yAt(1120, 4000, innerH), labelY: low.y })
  })

  it('moves the figures apart, the same way each, where the two rules are closer than a figure is tall', () => {
    const [high, low] = rulesFor(1500, 1400, 4000)

    expect([high.y, low.y]).toEqual([yAt(1500, 4000, innerH), yAt(1400, 4000, innerH)])
    expect(low.labelY! - high.labelY!).toBeCloseTo(AXIS_LABEL_HEIGHT)
    expect(high.y - high.labelY!).toBeCloseTo(low.labelY! - low.y)
  })

  it('moves the figure of a cheap month up to clear the zero, and leaves its rule', () => {
    const [high, low] = rulesFor(1940, 131, 4000)

    expect(low.y).toBe(yAt(131, 4000, innerH))
    expect(low.labelY).toBe(yAt(0, 4000, innerH) - AXIS_LABEL_HEIGHT)
    expect(high.labelY).toBe(high.y)
  })

  it('leaves out the low figure where both would crowd the zero, and keeps its rule', () => {
    const [high, low] = rulesFor(280, 150, 12_000)

    expect(high.labelY).toBe(yAt(0, 12_000, innerH) - AXIS_LABEL_HEIGHT)
    expect([low.y, low.labelY]).toEqual([yAt(150, 12_000, innerH), null])
  })

  it('leaves out a low figure that would stand nearer to the average line than to its own rule, and keeps the rule', () => {
    // On this axis the figure moves up to where 280 € would be, which is 140 € over its rule.
    const [high, low] = rulesFor(460, 140, 3460, 290)

    expect([low.y, low.labelY]).toEqual([yAt(140, 3460, innerH), null])
    expect(high.labelY).toBe(high.y)
    // Nearer to its own rule than to the average, it stays.
    expect(rulesFor(1940, 140, 3460, 430)[1].labelY).toBe(yAt(0, 3460, innerH) - AXIS_LABEL_HEIGHT)
    // One that did not move is on its own rule, however close the average is.
    expect(rulesFor(1940, 1120, 3460, 1125)[1].labelY).toBe(yAt(1120, 3460, innerH))
  })

  it.each([0, 0.3])('puts a low of %d €, which reads as zero, on the zero itself', (least) => {
    const [high, low] = rulesFor(280, least, 12_000)

    expect(low.labelY).toBe(yAt(0, 12_000, innerH))
    expect(high.labelY).toBe(yAt(0, 12_000, innerH) - AXIS_LABEL_HEIGHT)
  })

  it.each([10, 950, 4000, 125_000])('keeps the zero, and every figure whole and near its rule, up to %d €', (max) => {
    const zeroY = yAt(0, max, innerH)
    const shares = Array.from({ length: 41 }, (_, i) => i / 40)
    const pairs = shares.flatMap((h) => shares.filter((l) => l < h).map((l) => [h * max, l * max] as const))
    expect(pairs).toHaveLength(820)
    for (const [i, [most, least]] of pairs.entries()) {
      // The average is somewhere between the two, wherever that is.
      const between = (i % 9) / 8
      const extremes = { high: months(most)[0]!, low: months(least)[0]!, ofFinished: false }
      const average = ((least + (most - least) * between) * 100) | 0
      const [high, low] = trendRules(extremes, { maxVal: max * 100, avgSpendCents: average }, innerH, euros)
      const averageY = yAt(average, max * 100, innerH)
      const zeroIsLow = euros(least * 100) === euros(0)

      expect(coveredTicks([0], [high, low], max * 100, innerH).has(0)).toBe(zeroIsLow)
      expect(high.labelY).toBeGreaterThan(AXIS_LABEL_HEIGHT / 2)
      expect(Math.abs(high.labelY! - high.y)).toBeLessThanOrEqual(AXIS_LABEL_HEIGHT)
      expect(Math.abs(high.labelY! - averageY)).toBeGreaterThanOrEqual(Math.abs(high.labelY! - high.y) - 1e-6)
      if (low.labelY == null) {
        // Only where the dearest month is itself hardly off the baseline, or the average is close over the cheapest.
        const nearZero = most / max < (1.5 * AXIS_LABEL_HEIGHT) / innerH
        expect(nearZero || low.y - averageY < 2 * AXIS_LABEL_HEIGHT).toBe(true)
        continue
      }
      if (!zeroIsLow)
        expect(Math.abs(low.labelY - averageY)).toBeGreaterThanOrEqual(Math.abs(low.labelY - low.y) - 1e-6)
      expect(low.labelY - high.labelY!).toBeGreaterThanOrEqual(AXIS_LABEL_HEIGHT - 1e-6)
      expect(low.labelY).toBeLessThanOrEqual(zeroIsLow ? zeroY : zeroY - AXIS_LABEL_HEIGHT)
      expect(Math.abs(low.labelY - low.y)).toBeLessThanOrEqual(AXIS_LABEL_HEIGHT)
    }
  })
})

describe('coveredTicks', () => {
  const innerH = innerSize().h
  // A thousand euros is 37 units on this axis, so 12 units are about 324 €.
  const rule = (euro: number) => {
    const y = yAt(euro, 4000, innerH)
    return { which: 'high' as const, cents: euro * 100, y, labelY: y }
  }

  it('takes the amount of a gridline a figure would run into, and no other', () => {
    expect([...coveredTicks([0, 1000, 2000, 3000, 4000], [rule(1940), rule(1120)], 4000, innerH)]).toEqual([1000, 2000])
    expect([...coveredTicks([0, 1000, 2000, 3000, 4000], [rule(2500)], 4000, innerH)]).toEqual([])
    expect([...coveredTicks([0, 1000], [rule(1320)], 4000, innerH)]).toEqual([1000])
    expect([...coveredTicks([0, 1000], [rule(1330)], 4000, innerH)]).toEqual([])
  })

  it('goes by where the figure stands, not its rule', () => {
    const moved = { ...rule(1330), labelY: yAt(1200, 4000, innerH) }

    expect([...coveredTicks([1000], [moved], 4000, innerH)]).toEqual([1000])
    expect([...coveredTicks([1000], [{ ...rule(1000), labelY: null }], 4000, innerH)]).toEqual([])
  })
})

describe('trendMarks', () => {
  const model = (...spent: number[]) =>
    buildTrendModel(
      months(...spent).map((p) => ({
        month: p.month,
        totals: { incomeCents: 320_000, spendCents: p.spendCents, savedCents: 0, investedCents: 0, rate: null },
      })),
      new Map(),
    )

  const said = (
    openMonth: string,
    ...spent: number[]
  ) => {
    const { name, legend } = trendMarks(model(...spent), openMonth, EU_MONEY_FORMAT)
    return [name.replace('Spending bars and income line by month', ''), legend]
  }

  it('names both figures with their months, for who cannot see the rules', () => {
    expect(said(OVER, 1480, 1120, 1940)).toEqual([
      '. Spending was highest at 1.940 € in Mar and lowest at 1.120 € in Feb.',
      'High and low spend',
    ])
  })

  it('says the low is of the finished months while the month under way is below it, and only then', () => {
    expect(said('2026-04', 1480, 1120, 1940, 310)).toEqual([
      '. Spending was highest at 1.940 € in Mar and, of the finished months, lowest at 1.120 € in Feb.',
      'High, low (finished)',
    ])
    // Once it is over it is the low, and nothing needs saying.
    expect(said('2026-05', 1480, 1120, 1940, 310)[0]).toMatch(/ and lowest at 310 € in Apr\.$/)
    // The month under way is the highest, after one finished month and after several.
    expect(said('2026-02', 1480, 2500)[0]).toMatch(/highest at 2\.500 € in Feb and lowest at 1\.480 € in Jan\.$/)
    expect(said('2026-04', 1480, 1120, 1300, 2500)[0]).toMatch(
      /highest at 2\.500 € in Apr and lowest at 1\.120 € in Feb\.$/,
    )
    // No finished month yet.
    expect(said('2026-01', 1480)).toEqual(['', null])
  })

  it('changes nothing where there is nothing to mark', () => {
    expect(trendMarks(model(1480, 1480), OVER, EU_MONEY_FORMAT)).toEqual({
      rules: [],
      covered: new Set(),
      name: 'Spending bars and income line by month',
      legend: null,
    })
  })
})
