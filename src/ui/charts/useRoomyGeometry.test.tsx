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

const SERIES = [{ id: 'a', color: '#000', values: [0, 500_00] }]

/** A box whose width can change, which jsdom has none of: `resize` tells whoever watches it. */
function boxOf(width: number) {
  const box = { width }
  const watching = new Set<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      changed: () => void
      constructor(changed: () => void) {
        this.changed = changed
      }
      observe = () => watching.add(this.changed)
      disconnect = () => watching.delete(this.changed)
    },
  )
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box.width)
  const resize = (to: number) =>
    act(() => {
      box.width = to
      watching.forEach((changed) => changed())
    })
  return { resize }
}

/** A chart of 0 to 500 in `currency`: its amounts run to "500,00" and the currency's own sign. */
function drawn(
  currency: string,
  props: Partial<LinearChartProps> = {},
) {
  installFakeMatchMedia()
  const chartIn = (drawnIn: string) => (
    <LinearChart
      height={200}
      series={SERIES}
      xLabels={['', '']}
      formatValue={(cents, step) => formatMoneyAxis(cents, resolveMoneyFormat(drawnIn, 'de-DE'), step)}
      ariaLabel="A chart"
      tooltip={() => ({ title: '', lines: [] })}
      {...props}
    />
  )
  const { container, rerender } = render(chartIn(currency))
  return {
    redrawIn: (other: string) => rerender(chartIn(other)),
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
  vi.restoreAllMocks()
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

  it.each([
    {
      redrawn: 'with longer amounts',
      from: { currency: 'EUR', width: 340, px: 6, plot: 56 },
      to: { currency: 'CHF', width: 340, px: 6, plot: 68 },
    },
    {
      redrawn: 'with shorter ones',
      from: { currency: 'CHF', width: 340, px: 6, plot: 68 },
      to: { currency: 'EUR', width: 340, px: 6, plot: 56 },
    },
    {
      redrawn: 'at a new width, the amounts laid out at last',
      from: { currency: 'CHF', width: 340, px: 0, plot: 56 },
      to: { currency: 'CHF', width: 300, px: 6, plot: 68 },
    },
  ])('is measured again when the chart is redrawn $redrawn', ({ from, to }) => {
    const px = { current: from.px }
    layOutText(px)
    const box = boxOf(from.width)
    const chart = drawn(from.currency)
    expect(chart.plot()).toBe(from.plot)
    px.current = to.px
    box.resize(to.width)
    chart.redrawIn(to.currency)
    expect(chart.plot()).toBe(to.plot)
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
