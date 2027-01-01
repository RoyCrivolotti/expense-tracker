import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EU_MONEY_FORMAT } from '#src/engine/index.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { formatMoneyAxis } from '#src/ui/tabs/goals/chartTheme.ts'
import styles from './charts.module.css'
import { LinearChart, type LinearChartProps } from './LinearChart'
import { finestShortStep, niceScale } from './linearScale'

/** The amounts beside a chart of `values`, top to bottom as the axis lists them. */
function figures(
  values: number[],
  props: Partial<LinearChartProps> = {},
): string[] {
  installFakeMatchMedia()
  const { container, unmount } = render(
    <LinearChart
      height={200}
      series={[{ id: 'a', color: '#000', values }]}
      xLabels={values.map(() => '')}
      formatValue={(cents, step) => formatMoneyAxis(cents, EU_MONEY_FORMAT, step)}
      ariaLabel="A chart"
      tooltip={() => ({ title: '', lines: [] })}
      {...props}
    />,
  )
  const drawn = [...container.querySelectorAll(`text.${styles.yLabel}`)].map((text) => text.textContent)
  unmount()
  return drawn
}

const EURO = 100
const BALANCES = [0, 1, 150, 99_950, 100_000 * EURO, 999_995 * EURO, 1_060_000 * EURO]
const CHANGES = [0, 1, 30, 2_500, 40_000, 3_000_000, 250_000_000]
/** Each balance before each change: both up, both as a debt, and from a debt to an amount. */
const PAIRS = BALANCES.flatMap((balance) =>
  CHANGES.flatMap((change) => [
    [balance, balance + change],
    [-balance - change, -balance],
    [-balance, change],
  ]),
)

/** Every way the app's charts set their axis, by what each passes (`LinearChartProps`). */
const AXES: [string, Partial<LinearChartProps>][] = [
  ['from zero', {}],
  ['fitted to what is in view', { fitDomain: true }],
  ['fitted, on a phone', { fitDomain: true, height: 180 }],
  ['a quiet grid', { grid: 'quiet' }],
  ['topped at a gridline', { topAtGridline: true }],
  ['quiet, topped and edge to edge', { grid: 'quiet', topAtGridline: true, edgeToEdge: true }],
  ['short', { height: 110, padTop: 8 }],
]

describe('the amounts beside a chart', () => {
  it.each(AXES)('are each written once: %s', (_, props) => {
    for (const values of PAIRS) {
      const drawn = figures(values, props)
      expect(new Set(drawn).size, `${values.join(' to ')}: ${drawn.join(', ')}`).toBe(drawn.length)
    }
  })

  it.each([
    ['a balance that moved by cents', [100_000_00, 100_000_30], ['100,0k €']],
    ['one between two amounts the axis can write', [100_010_00, 100_040_00], ['100,0k €']],
    ['one that moved by a few hundred', [100_000_00, 100_240_00], ['100,0k €', '100,1k €', '100,2k €']],
    ['a smaller one that moved by a few euros', [90_000_00, 90_024_00], ['90,00k €', '90,01k €', '90,02k €']],
    ['a debt that barely moved', [-100_000_30, -100_000_00], ['-100,0k €']],
    ['millions that moved by less than a thousand', [1_060_000_00, 1_060_400_00], ['1,060M €']],
    ['a few cents', [0, 2], ['0,00 €', '0,01 €', '0,02 €']],
    ['one reading', [123_456_78], ['123,5k €']],
  ])('say what the axis can tell apart: %s', (_, values, expected) => {
    expect(figures(values, { fitDomain: true })).toEqual(expected)
  })

  it('leave an axis alone that told its amounts apart', () => {
    for (const [min, max] of [
      [0, 93],
      [0, 2_050_000],
      [-40_000, 120_000],
      [1_000_000_00, 1_060_000_00],
    ] as const)
      expect(niceScale(min, max, 5, 7, finestShortStep(min, max))).toEqual(niceScale(min, max))
  })
})
