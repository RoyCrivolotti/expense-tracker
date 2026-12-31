import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AnalyticsPeriod, CompareMode, OverviewKpis, OverviewTotals } from '#src/engine/index.ts'
import { ChangeChip } from '../shared/ChangeChip'
import { HeadlineFigures } from './HeadlineFigures'
import moneyStyles from '#src/ui/components/Money.module.css'
import styles from './overview.module.css'

function totals(partial: Partial<OverviewTotals> = {}): OverviewTotals {
  return { incomeCents: 0, spendCents: 12000, savedCents: -12000, investedCents: 0, rate: null, ...partial }
}

function kpisOf(
  current: Partial<OverviewTotals>,
  baseline: Partial<OverviewTotals> | null,
): OverviewKpis {
  return { current: totals(current), baseline: baseline && totals(baseline), openDayLimit: null, series: [] }
}

function show(
  kpis: OverviewKpis,
  period: AnalyticsPeriod = 'month',
  compare: CompareMode = 'prevMonth',
) {
  return render(<HeadlineFigures kpis={kpis} period={period} compare={compare} />)
}

/** The lead sentence, as one string. */
const sentence = () => document.querySelector(`.${styles.leadSentence}`)?.textContent
/** Each row of the list: its name, figure and change line. */
const rows = () =>
  [...document.querySelectorAll(`.${styles.figureRow}`)].map((row) => [
    row.querySelector(`.${styles.figureName}`)?.textContent,
    row.querySelector(`.${styles.figureAmount}`)?.firstChild?.textContent,
    row.querySelector(`.${styles.figureChange}`)?.textContent,
  ])

/** That the lead sentence says what the tile's chip said for the same figures. */
function expectSameStory(
  chip: string,
  said: string,
  value: number,
  where: string,
) {
  if (chip === 'no comparison') return expect(said, where).toMatch(/^No comparison/)
  if (chip === 'flat') return expect(said, where).toMatch(/^(No real change|Nothing spent, the same)/)
  if (chip === 'new')
    return expect(said, where).toMatch(value > 0 ? /^More than .* \(0 €\)\.$/ : /^Less than .* \(0 €\)\.$/)
  const [arrow, size] = chip.split(' ')
  if (value === 0) return expect(said, where).toMatch(/^Nothing spent, against/)
  return expect(said, where).toContain(`${size} ${arrow === '▲' ? 'more' : 'less'} than`)
}

describe('the lead figure', () => {
  it('leads with what was spent and says how it compares, with the figure it is set against', () => {
    show(kpisOf({ spendCents: 13100 }, { spendCents: 28400 }))

    expect(screen.getByText('Spent')).toBeInTheDocument()
    expect(document.querySelector(`.${styles.leadValue}`)?.textContent).toBe('131 €')
    expect(sentence()).toBe('54% less than last month (284 €).')
    // Spending down is good news, so it is in the good colour.
    expect(screen.getByText('54% less')).toHaveClass(styles.figureChangeGood!)
  })

  it('says more, in the bad colour, when spending went up', () => {
    show(kpisOf({ spendCents: 33600 }, { spendCents: 30000 }))

    expect(sentence()).toBe('12% more than last month (300 €).')
    expect(screen.getByText('12% more')).toHaveClass(styles.figureChangeBad!)
  })

  // Spent and its baseline, in cents, for each shape of the sentence. 1.000 € against 1.009 € is
  // 0.9% more, over the 0.8% flat band; against 1.007 € it is 0.7%, inside it.
  const SHAPES: [string, number, number | null][] = [
    ['over the flat band', 100900, 100000],
    ['inside the flat band', 100700, 100000],
    ['less', 50000, 100000],
    ['nothing against something', 0, 46100],
    ['nothing against nothing', 0, 0],
    ['something against nothing', 5000, 0],
    ['no history', 5000, null],
  ]
  const EXPECTED: [AnalyticsPeriod, CompareMode, string[]][] = [
    [
      'month',
      'prevMonth',
      [
        '1% more than last month (1.000 €).',
        'No real change from last month (1.000 €).',
        '50% less than last month (1.000 €).',
        'Nothing spent, against 461 € last month.',
        'Nothing spent, the same as last month.',
        'More than last month (0 €).',
        'No comparison with last month.',
      ],
    ],
    [
      'month',
      'avg3',
      [
        '1% more than your 3-month average (1.000 €).',
        'No real change from your 3-month average (1.000 €).',
        '50% less than your 3-month average (1.000 €).',
        'Nothing spent, against your 3-month average of 461 €.',
        'Nothing spent, the same as your 3-month average.',
        'More than your 3-month average (0 €).',
        'No comparison with your 3-month average.',
      ],
    ],
    [
      'month',
      'prevYear',
      [
        '1% more than the same month last year (1.000 €).',
        'No real change from the same month last year (1.000 €).',
        '50% less than the same month last year (1.000 €).',
        'Nothing spent, against 461 € in the same month last year.',
        'Nothing spent, as in the same month last year.',
        'More than the same month last year (0 €).',
        'No comparison with the same month last year.',
      ],
    ],
    [
      'ytd',
      'prevMonth',
      [
        '1% more than the same months last year (1.000 €).',
        'No real change from the same months last year (1.000 €).',
        '50% less than the same months last year (1.000 €).',
        'Nothing spent, against 461 € in the same months last year.',
        'Nothing spent, as in the same months last year.',
        'More than the same months last year (0 €).',
        'No comparison with the same months last year.',
      ],
    ],
    [
      'last12',
      'prevMonth',
      [
        '1% more than the year before (1.000 €).',
        'No real change from the year before (1.000 €).',
        '50% less than the year before (1.000 €).',
        'Nothing spent, against 461 € in the year before.',
        'Nothing spent, the same as the year before.',
        'More than the year before (0 €).',
        'No comparison with the year before.',
      ],
    ],
  ]
  for (const [period, compare, sentences] of EXPECTED) {
    it(`reads as a sentence in every shape against ${period === 'month' ? compare : period}`, () => {
      SHAPES.forEach(([, value, baseline], i) => {
        const view = show(
          kpisOf({ spendCents: value }, baseline === null ? null : { spendCents: baseline }),
          period,
          compare,
        )
        expect(sentence()).toBe(sentences[i])
        view.unmount()
      })
    })
  }

  it('says less than nothing, without a percentage, when refunds take spending below a month with none', () => {
    show(kpisOf({ spendCents: -2000 }, { spendCents: 0 }))
    expect(sentence()).toBe('Less than last month (0 €).')
  })

  it('writes a change of a thousand percent or more with the app’s thousands mark', () => {
    show(kpisOf({ spendCents: 2_000_000 }, { spendCents: 10_000 }))
    expect(sentence()).toBe('19.900% more than last month (100 €).')
  })

  it('colours nothing spent as good news when something was spent before', () => {
    show(kpisOf({ spendCents: 0 }, { spendCents: 46100 }))
    expect(screen.getByText('Nothing spent')).toHaveClass(styles.figureChangeGood!)
  })

  it('never tells a different story from the chip the tile showed for the same figures', () => {
    const baselines = [null, 0, 1, 10000, 46100, 100000]
    const values = [-2000, 0, 1, 9920, 9921, 10000, 10079, 10080, 13100, 46100, 99999, 250000]
    for (const baseline of baselines) {
      for (const value of values) {
        const chipView = render(<ChangeChip value={value} baseline={baseline} upGood={false} />)
        const chip = chipView.container.textContent ?? ''
        chipView.unmount()
        const view = show(kpisOf({ spendCents: value }, baseline === null ? null : { spendCents: baseline }))
        const said = sentence() ?? ''
        view.unmount()
        expectSameStory(chip, said, value, `${value} against ${baseline}: chip "${chip}", sentence "${said}"`)
      }
    }
  })
})

describe('the list of figures', () => {
  it('lists income, net saved, the savings rate and investing, each with its change and what it is against', () => {
    show(
      kpisOf(
        { incomeCents: 320000, spendCents: 13100, savedCents: 306900, rate: 0.959, investedCents: 0 },
        { incomeCents: 320000, spendCents: 46100, savedCents: 273900, rate: 0.856, investedCents: 40000 },
      ),
    )

    expect(rows()).toEqual([
      ['Income', '3.200 €', 'flat vs 3.200 €'],
      ['Net saved', '3.069 €', 'up 12% vs 2.739 €'],
      ['Savings rate', '95,9%', 'up 10 pts vs 85,6%'],
      ['Invested', '0 €', 'down 100% vs 400 €'],
    ])
    const change = (name: string) =>
      [...document.querySelectorAll(`.${styles.figureRow}`)]
        .find((r) => r.textContent?.startsWith(name))
        ?.querySelector(`.${styles.figureChange}`)
    expect(change('Income')).toHaveClass(styles.figureChangeFlat!)
    expect(change('Net saved')).toHaveClass(styles.figureChangeGood!)
    expect(change('Invested')).toHaveClass(styles.figureChangeBad!)
  })

  it('reads the savings rate within half a point as flat, one point in the singular and more in the plural', () => {
    const line = () => rows().find(([name]) => name === 'Savings rate')?.[2]
    const cases: [number, string][] = [
      [0.904, 'flat vs 90,0%'],
      [0.896, 'flat vs 90,0%'],
      [0.906, 'up 1 pt vs 90,0%'],
      [0.894, 'down 1 pt vs 90,0%'],
      [0.92, 'up 2 pts vs 90,0%'],
    ]
    for (const [rate, expected] of cases) {
      const view = show(kpisOf({ incomeCents: 100000, rate }, { incomeCents: 100000, rate: 0.9 }))
      expect(line()).toBe(expected)
      view.unmount()
    }
  })

  it('shows a dash when the rate does not exist, and says that there is no income and not that there is no comparison', () => {
    // No income: the savings rate is not 0%, it is not a number at all.
    show(kpisOf({}, { incomeCents: 300000, savedCents: 288000, rate: 0.96 }))

    const rate = rows().find(([name]) => name === 'Savings rate')
    expect(rate).toEqual(['Savings rate', '—', 'no income'])
    expect(screen.queryByText(/pts/)).toBeNull()
  })

  it('says new against nothing and no comparison where history does not reach', () => {
    const view = show(kpisOf({ incomeCents: 100000 }, { incomeCents: 0 }))
    expect(rows()[0]).toEqual(['Income', '1.000 €', 'new'])
    view.unmount()

    show(kpisOf({ incomeCents: 100000 }, null))
    expect(rows().map(([, , line]) => line)).toEqual([
      'no comparison',
      'no comparison',
      'no comparison',
      'no comparison',
    ])
  })

  it('sets each money figure with natural digits and a small symbol, and the rate as plain text', () => {
    const { container } = show(
      kpisOf({ incomeCents: 320000, spendCents: 13100, savedCents: 306900, rate: 0.959 }, null),
    )
    const income = screen.getByText((_, node) => node?.textContent === '3.200 €' && node.tagName === 'SPAN')
    expect(income).toHaveClass(moneyStyles.figure!)
    expect(income.querySelector(`.${moneyStyles.minor}`)).toHaveTextContent('€')
    // Spent leads, then income, net saved and invested; the rate is not money.
    expect(container.querySelectorAll(`.${moneyStyles.figure}`)).toHaveLength(4)
    expect(screen.getByText(/^95,9/).querySelector(`.${moneyStyles.minor}`)).toBeNull()
  })
})
