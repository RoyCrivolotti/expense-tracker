import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveMoneyFormat } from '#src/engine/index.ts'
import { installFakeMatchMedia } from '#src/testing/fakeMatchMedia.ts'
import { formatMoneyAxis } from '#src/ui/tabs/goals/chartTheme.ts'
import styles from './charts.module.css'
import { LinearChart, type LinearChartProps } from './LinearChart'

/** Lays out the amounts, which jsdom does not: each is as wide as its letters, `px` apiece. */
function layOutText(px: { current: number }) {
  const lengthOf = function (this: SVGElement) {
    return (this.textContent ?? '').length * px.current
  }
  Object.defineProperty(SVGElement.prototype, 'getComputedTextLength', { value: lengthOf, configurable: true })
}

/** A chart of 0 to 500 in `currency`: its amounts run to "500,00" and the currency's own sign. */
function drawn(
  currency: string,
  props: Partial<LinearChartProps> = {},
) {
  installFakeMatchMedia()
  const format = resolveMoneyFormat(currency, 'de-DE')
  const { container } = render(
    <LinearChart
      height={200}
      series={[{ id: 'a', color: '#000', values: [0, 500_00] }]}
      xLabels={['', '']}
      formatValue={(cents, step) => formatMoneyAxis(cents, format, step)}
      ariaLabel="A chart"
      tooltip={() => ({ title: '', lines: [] })}
      {...props}
    />,
  )
  return {
    /** Where the plot starts: its gridlines' left end. */
    plot: () => Number(container.querySelector(`line.${styles.gridLine}`)!.getAttribute('x1')),
    /** Where the amounts end. */
    amounts: () => Number(container.querySelector(`text.${styles.yLabel}`)!.getAttribute('x')),
  }
}

afterEach(() => {
  Reflect.deleteProperty(SVGElement.prototype, 'getComputedTextLength')
  Reflect.deleteProperty(document, 'fonts')
  vi.unstubAllGlobals()
})

describe('the room for the amounts beside a chart', () => {
  it.each([
    { amount: '500,00 €', currency: 'EUR', px: 5, plot: 56 },
    { amount: '500,00 CHF', currency: 'CHF', px: 6, plot: 68 },
    { amount: '500,00 CHF, where a letter is no whole number of pixels', currency: 'CHF', px: 6.03, plot: 69 },
    { amount: 'an amount that is not laid out', currency: 'CHF', px: 0, plot: 56 },
  ])('holds the longest of them: $amount', ({ currency, px, plot }) => {
    layOutText({ current: px })
    const chart = drawn(currency)
    expect(chart.plot()).toBe(plot)
    expect(chart.amounts()).toBe(plot - 8)
  })

  it('is none in a chart drawn edge to edge, which has them inside', () => {
    layOutText({ current: 6 })
    expect(drawn('CHF', { edgeToEdge: true }).plot()).toBe(0)
  })

  it('is measured again once the app’s own font is here', async () => {
    const px = { current: 6 }
    layOutText(px)
    let arrive = () => {}
    const ready = new Promise<void>((resolve) => {
      arrive = resolve
    })
    Object.defineProperty(document, 'fonts', { value: { ready }, configurable: true })
    const chart = drawn('CHF')
    px.current = 7
    await act(async () => {
      arrive()
      await ready
    })
    expect(chart.plot()).toBe(78)
  })
})
