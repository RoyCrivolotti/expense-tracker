import { useLayoutEffect, useState, type RefObject } from 'react'
import styles from './charts.module.css'

/** The clear space between an amount beside a chart and the plot. */
export const AMOUNT_GAP = 8

/** The amounts beside a chart: its axis' own, and any other that is marked as one. */
const AMOUNTS = `.${styles.yLabel}, [data-amount]`

/** How wide the longest amount beside the chart is, in the drawing's units: 0 where it is not laid out. */
function longestAmount(svg: SVGSVGElement): number {
  const amounts = [...svg.querySelectorAll<SVGTextElement>(AMOUNTS)]
  // jsdom lays nothing out and has no such method, whatever its type says.
  return Math.max(0, ...amounts.map((text) => (text as Partial<SVGTextElement>).getComputedTextLength?.() ?? 0))
}

/**
 * Tells `onRoom` how far in a chart's plot has to start for the longest amount beside it to be whole: `least`, or more
 * where that is too little. Measured before the chart is painted, and again when `drawn`, what the amounts are worked out
 * from, is another.
 */
export function useMeasuredRoom(
  svgRef: RefObject<SVGSVGElement | null>,
  drawn: unknown,
  least: number,
  onRoom: (left: number) => void,
): void {
  useLayoutEffect(() => {
    const fit = () => {
      const svg = svgRef.current
      if (svg) onRoom(Math.max(least, Math.ceil(longestAmount(svg)) + AMOUNT_GAP))
    }
    fit()
    // The app's own font can arrive after the first drawing, and its letters are wider or narrower. jsdom has no fonts.
    void (document as Partial<Document>).fonts?.ready.then(fit)
  }, [svgRef, drawn, least, onRoom])
}

/** How far in a chart's plot starts, for a chart whose amounts are known before it is (see `useMeasuredRoom`). */
export function useAmountRoom(
  svgRef: RefObject<SVGSVGElement | null>,
  drawn: unknown,
  least: number,
): number {
  const [left, setLeft] = useState(least)
  useMeasuredRoom(svgRef, drawn, least, setLeft)
  return left
}
