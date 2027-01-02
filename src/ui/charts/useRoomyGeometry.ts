import { useState, type RefObject } from 'react'
import { PAD, useGeometry, type AxisOptions, type ChartGeometry } from './linearChartGeometry'
import type { LinearChartProps } from './LinearChart'
import { useMeasuredRoom } from './useAmountRoom'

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
  // A chart drawn edge to edge has its amounts inside the plot, and no use for the room beside it.
  const amounts = geo.edgeToEdge ? [] : geo.ticks.map((tick) => props.formatValue(tick, geo.tickStep))
  // The width as well: a chart first drawn where nothing is laid out is measured once its box has a width.
  useMeasuredRoom(svgRef, [width, ...amounts].join('\n'), PAD.left, setLeft)
  return geo
}
