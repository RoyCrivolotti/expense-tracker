import { useMemo, type RefObject } from 'react'
import { useElementSize } from '../hooks/useElementSize'
import type { ChartSeries } from './LinearChart'
import { drawnValuesOf, placesOf } from './steppedPoints'
import { collectDomain, finestShortStep, makeScale, niceScale, stackAreas } from './linearScale'
import { topAtGridlineScale } from './axisTop'

const FALLBACK_W = 360
/** The least a chart that fills its box is drawn at: below it there is no plot, only its margins. */
const MIN_FILL_H = 120
/** A quiet grid's most lines, the axis' own at zero among them. */
const QUIET_TICKS = 3
/** The height an axis label needs clear between it and the next, in px (they are 11px, charts.module.css). */
const LABEL_GAP_PX = 16
export const PAD = { top: 16, right: 16, bottom: 28, left: 56 }
/** From an amount beside the chart to the plot. */
export const AMOUNT_GAP = 8
/** How far in from the borders the words of a chart drawn edge to edge stay, which is where the page's own text starts. */
export const EDGE_INSET = 16
/** How far in from the borders the focused place is marked at least, so its dots are whole at the first and the last. */
const MARK_INSET = 6

/** Where the focused place is marked, for a place at `x`. */
export function markXOf(
  x: number,
  { left, right, edgeToEdge }: { left: number; right: number; edgeToEdge: boolean },
): number {
  return edgeToEdge ? Math.min(Math.max(x, left + MARK_INSET), right - MARK_INSET) : x
}

function envelopeOf(s: ChartSeries): number[] {
  return s.band ? [...s.band.lo, ...s.band.hi, ...(s.band.loPre ?? []), ...(s.band.hiPre ?? [])] : []
}

/** How the value axis is set, as LinearChart's props of the same names say. */
export interface AxisOptions {
  refLines: number[]
  yDomainMax: number | undefined
  fitDomain: boolean | undefined
  padTop: number | undefined
  places: number | undefined
  grid: 'quiet' | undefined
  topAtGridline: boolean | undefined
  edgeToEdge: boolean | undefined
  /** The room left of the plot for the amounts beside it, which a chart drawn edge to edge has inside. */
  left: number
}

/** The plot's sides, and where its words may be: inside them, or clear of the screen's borders where they reach those. */
function plotSides(
  width: number,
  edgeToEdge: boolean,
  left: number,
) {
  if (edgeToEdge)
    return { left: 0, right: width, innerW: width, textLeft: EDGE_INSET, textRight: width - EDGE_INSET, edgeToEdge }
  const right = width - PAD.right
  return { left, right, innerW: right - left, textLeft: left, textRight: right, edgeToEdge }
}

export function useGeometry(
  series: ChartSeries[],
  width: number,
  height: number,
  axis: AxisOptions,
) {
  const { refLines, yDomainMax, fitDomain, padTop: padTopProp, places = 0, grid, topAtGridline = false, left } = axis
  const edgeToEdge = axis.edgeToEdge ?? false
  const sides = useMemo(() => plotSides(width, edgeToEdge, left), [width, edgeToEdge, left])
  return useMemo(() => {
    // Kept inside the box: a padTop at or past the plot's bottom edge would give the clip
    // path a negative height and draw nothing, and a negative one pushes the plot off the top.
    const padTop = Math.max(0, Math.min(padTopProp ?? PAD.top, height - PAD.bottom - 1))
    const n = Math.max(places, ...series.filter((s) => s.kind !== 'scatter' && s.kind !== 'band').map(placesOf))
    const innerH = height - padTop - PAD.bottom
    const areaSeries = series.filter((s) => s.kind === 'area')
    const stackedBands = stackAreas(areaSeries.map((a) => a.values))
    const stackedValues = stackedBands.flatMap((b) => [...b.lo, ...b.hi])
    const envelopeValues = series.filter((s) => s.kind === 'band').flatMap(envelopeOf)
    const scatterValues = series.filter((s) => s.kind === 'scatter').flatMap((s) => s.points?.map((p) => p.value) ?? [])
    const lineValues = series
      .filter((s) => s.kind !== 'area' && s.kind !== 'band' && s.kind !== 'scatter')
      .flatMap(drawnValuesOf)
    // A band is the spread around a line, not the thing being read: a wide one would set
    // the axis and leave the lines squeezed under it. It is held to the height of what it
    // surrounds and clipped there, so the axis fits the lines.
    const solidMax = Math.max(...[...lineValues, ...stackedValues, ...scatterValues].filter(Number.isFinite))
    const bandCap = solidMax > 0 ? solidMax : Infinity
    const domain = collectDomain(
      [lineValues, stackedValues, envelopeValues.map((v) => Math.min(v, bandCap)), scatterValues],
      refLines,
      fitDomain !== true,
    )
    // yDomainMax raises the floor rather than overriding outright, so a caller
    // holding the scale still (the Nominal view while a rate is previewed) can never
    // clip a line or check-in that legitimately extends past it.
    const effectiveMax = yDomainMax !== undefined ? Math.max(domain.max, yDomainMax) : domain.max
    // Topped at a gridline, the axis ends on a round figure close above the highest line, with its lines evenly under
    // it: a quiet grid's few, or what the height can label.
    const quietTop = grid === 'quiet' && topAtGridline
    // A quiet grid below zero gets one line more, so zero keeps its line and the top can still sit close above.
    const quietLines = domain.min < 0 ? QUIET_TICKS + 1 : QUIET_TICKS
    const lines = quietTop ? Math.min(quietLines, Math.max(QUIET_TICKS, maxTicksFor(innerH))) : maxTicksFor(innerH)
    const nice = topAtGridline
      ? topAtGridlineScale(domain.min, effectiveMax, lines, LABEL_GAP_PX / Math.max(1, innerH))
      : niceScale(domain.min, effectiveMax, 5, lines, finestShortStep(domain.min, effectiveMax))
    const scaleY = makeScale(nice.min, nice.max, padTop + innerH, padTop)
    const xForIndex = (i: number) =>
      n <= 1 ? sides.left + sides.innerW / 2 : sides.left + (i / (n - 1)) * sides.innerW
    return {
      n,
      padTop,
      innerH,
      ...sides,
      stackedBands,
      areaSeries,
      ticks: grid === 'quiet' && !quietTop ? quietTicks(nice.ticks) : nice.ticks,
      tickStep: nice.step,
      solidGrid: grid === 'quiet',
      scaleY,
      xForIndex,
    }
  }, [series, sides, height, refLines, yDomainMax, fitDomain, padTopProp, places, grid, topAtGridline])
}

/**
 * The size the chart is drawn at: its wrapper's width, and its height prop, or the wrapper's own
 * once it has been measured when the chart fills its box (never so little that the plot is gone).
 */
export function useChartBox(
  ref: RefObject<HTMLElement | null>,
  height: number,
  fillHeight: boolean | undefined,
) {
  const size = useElementSize(ref, { width: FALLBACK_W, height }, fillHeight)
  const measured = fillHeight && size.height > 0
  return { width: size.width, height: measured ? Math.max(MIN_FILL_H, size.height) : height }
}

/** One axis label per 26px of plot: closer than that, labels at 11px start to touch. */
function maxTicksFor(innerH: number): number {
  return Math.max(2, Math.floor(innerH / 26) + 1)
}

/**
 * The scale's ticks thinned evenly to three at most, counted from zero where the axis has it (so the zero line stays)
 * and from the bottom otherwise. The scale itself is the usual one, so the lines that are left sit exactly where they
 * would on a full grid.
 */
export function quietTicks(ticks: number[]): number[] {
  const every = Math.max(1, Math.ceil((ticks.length - 1) / (QUIET_TICKS - 1)))
  const from = Math.max(0, ticks.indexOf(0))
  return ticks.filter((_, i) => (i - from) % every === 0)
}

export type ChartGeometry = ReturnType<typeof useGeometry>
