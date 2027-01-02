import { useLayoutEffect, useState, type RefObject } from 'react'
import { AMOUNT_GAP, PAD, useGeometry, type AxisOptions, type ChartGeometry } from './linearChartGeometry'
import type { LinearChartProps } from './LinearChart'
import styles from './charts.module.css'

/** How wide the longest amount beside the chart is drawn: 0 where it is not laid out. */
function longestAmount(svg: SVGSVGElement): number {
  const amounts = [...svg.querySelectorAll<SVGTextElement>(`.${styles.yLabel}`)]
  // jsdom lays nothing out and has no such method, whatever its type says.
  return Math.max(0, ...amounts.map((text) => (text as Partial<SVGTextElement>).getComputedTextLength?.() ?? 0))
}

/** What sets the chart's value axis, read off its props. */
function axisOf(props: LinearChartProps): Omit<AxisOptions, 'left'> {
  const { refLines = [], yDomainMax, fitDomain, padTop, places, grid, topAtGridline, edgeToEdge } = props
  return { refLines, yDomainMax, fitDomain, padTop, places, grid, topAtGridline, edgeToEdge }
}

/**
 * The chart's geometry, with room on its left for the longest amount beside it. The usual margin holds an amount in euros;
 * one that ends in "CHF" or starts with "MX$" is longer, and lost its first digit at the chart's edge. Measured before the
 * chart is painted, and the height alone sets which amounts there are, so a wider margin never changes them.
 */
export function useRoomyGeometry(
  svgRef: RefObject<SVGSVGElement | null>,
  props: LinearChartProps,
  width: number,
  height: number,
): ChartGeometry {
  const [left, setLeft] = useState(PAD.left)
  const geo = useGeometry(props.series, width, height, { ...axisOf(props), left })
  // A chart drawn edge to edge has its amounts inside the plot.
  const amounts = geo.edgeToEdge ? '' : geo.ticks.map((tick) => props.formatValue(tick, geo.tickStep)).join('\n')
  useLayoutEffect(() => {
    if (amounts === '') return
    const fit = () => {
      const svg = svgRef.current
      if (svg) setLeft(Math.max(PAD.left, Math.ceil(longestAmount(svg)) + AMOUNT_GAP))
    }
    fit()
    // The app's own font can arrive after the first drawing, and its letters are wider or narrower. jsdom has no fonts.
    void (document as Partial<Document>).fonts?.ready.then(fit)
  }, [svgRef, amounts, width])
  return geo
}
