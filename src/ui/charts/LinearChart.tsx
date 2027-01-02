import { useCallback, useEffect, useId, useRef, type RefObject } from 'react'
import { claimActiveTooltip, releaseActiveTooltip } from './activeTooltipRegistry'
import { ChartTooltip, type TooltipLine } from './ChartTooltip'
import { describedBy, tabIndexFor, tooltipShows } from './linearChartKeys'
import { StepKeysHint } from './StepKeysHint'
import type { AnnotationDot, ChartAnnotations, RefHighlight } from './chartReferenceLayers'
import type { LabeledMarker, LifeEventMarker } from './linearChartParts'
import type { StartMark } from './ChartStartMarks'
import { useChartFocus, type ChartFocusOptions } from './useChartFocus'
import { useSvgAnchor } from './useSvgAnchor'
import type { ScatterPoint } from './linearScale'
import type { ValueTagSpec } from './valueTags'
import { useChartBox, type ChartGeometry } from './linearChartGeometry'
import { useRoomyGeometry } from './useRoomyGeometry'
import { ChartFocusLayers, ChartLineLayers, ChartPlotLayers } from './linearChartLayers'
import { ChartEdgeValueLabels } from './chartAxisLabels'
import { ChartMarkLayers } from './linearChartMarkLayers'
import { ChartExtremes, type ChartExtremeMarks } from './ChartExtremes'
import styles from './charts.module.css'

export type { ScatterPoint, AnnotationDot, ChartAnnotations, ChartExtremeMarks }

/**
 * A reference that moves across the chart, drawn as a thin dashed line: a target in the other money,
 * which rises or falls with the inflation between one year and the next. One value per x place. It is
 * not a series, so it has no focus dot and no tooltip row, and it does not set the axis (it is clipped
 * where it leaves the plot).
 */
export interface ChartRefCurve {
  id: string
  values: number[]
}

export interface ChartSeries {
  id: string
  color: string
  /**
   * Projection values aligned to x-axis indices. For 'scatter' kind, pass [].
   * A line may have fewer values than the axis has places, and then it ends where its values do:
   * the axis is as long as the longest one.
   */
  values: number[]
  /**
   * For a line: what each place reached just before its value, where a payment or event lands on
   * it. The line climbs to this and drops straight to `values`, instead of sloping across the year.
   * Aligned to `values`; a place with nothing to say, or no entry, has no step.
   */
  preStep?: number[]
  kind?: 'line' | 'area' | 'scatter' | 'band'
  dashed?: boolean
  width?: number
  /**
   * Where each value sits on the x axis, for a line or band that does not start on one of the axis'
   * places (a scenario that starts part-way along it). Aligned to `values` (and the band's edges),
   * increasing. Without it value i sits at place i.
   */
  xs?: number[]
  /** Paired lower/upper envelope values, and what each reached just before (as `preStep`). Used only when kind === 'band'. */
  band?: { lo: number[]; hi: number[]; loPre?: number[]; hiPre?: number[] }
  /** Sparse check-in actuals. Used only when kind === 'scatter'. */
  points?: ScatterPoint[]
  /** Join scatter points in x order, so readings over time read as a line. */
  connect?: boolean
  /** Draw a marker at each point. Off for a projection given as points, which is a line. */
  dots?: boolean
  /**
   * A projection given as points that is read like a line: at the focused year it gets a value tag
   * (when the chart has them) and a hollow dot. Without it a scatter series is only its readings.
   */
  tagged?: boolean
}

export interface LinearChartProps {
  height: number
  /**
   * Room above the plot, for the top axis label to sit in. A chart with little height to spare
   * can ask for less than the default.
   */
  padTop?: number
  series: ChartSeries[]
  xLabels: string[]
  /** A tick's label. `step` is the distance between ticks, so a label can be as precise as telling them apart takes. */
  formatValue: (
    v: number,
    step: number,
  ) => string
  ariaLabel: string
  tooltip: (index: number) => { title: string; lines: TooltipLine[] }
  refLines?: number[]
  /** Reference lines that are not flat; see `ChartRefCurve`. */
  refCurves?: ChartRefCurve[]
  /** The reference line picked to stand out, drawn bright and solid while the others fade: a flat line's value, or a curve's id. */
  refHighlight?: RefHighlight
  /** Marks on the picked line: where each path reaches it, and a note at its right end. */
  annotations?: ChartAnnotations | undefined
  /** Where lines that start part-way along the axis begin; see `ChartStartMarks`. */
  startMarks?: StartMark[] | undefined
  /** How many of the axis' places to show at least, where it runs on past every line drawn. */
  places?: number | undefined
  markerYears?: { yearIndex: number }[]
  /** Life event markers: fractional x-axis indices with labels (e.g. year 3 → yearIndex 3). */
  lifeEventMarkers?: LifeEventMarker[]
  /** Turning points the chart names: a dashed line across the plot with its label (see `ChartLabeledMarkers`). */
  labeledMarkers?: readonly LabeledMarker[]
  /** Index of the current year in the x-axis for a "today" vertical marker. */
  todayIndex?: number
  tooltipMode?: 'full' | 'hidden'
  /** Passed straight through to `ChartTooltip`; see its own doc comment. Defaults to true. */
  dockBelow?: boolean | 'never' | undefined
  /** Passed straight through to `ChartTooltip`; see its own doc comment. */
  dockPast?: RefObject<HTMLElement | null> | undefined
  /** A docked card stays inside the card its chart is in, clear of the readings it is about where that can be. */
  dockInside?: boolean | undefined
  /** Passed straight through to `ChartTooltip`; see its own doc comment. */
  oneLine?: boolean | undefined
  /** Passed straight through to `ChartTooltip`; see its own doc comment. */
  lineKeys?: boolean | undefined
  /** Passed straight through to `ChartTooltip` as `solid`; see its own doc comment. */
  solidCard?: boolean | undefined
  /** A target above the top of the chart (the FI number), marked on its top edge instead of stretching the axis to it. */
  aboveTop?: { label: string; title: string } | undefined
  onActiveIndexChange?: (index: number | null) => void
  /** Floor for the auto-computed Y-axis max: holds the scale still while what is drawn changes (a previewed inflation rate). */
  yDomainMax?: number | undefined
  /** Fit the Y axis to the values in view instead of anchoring it at zero. */
  fitDomain?: boolean
  /** How the focused year behaves; see `ChartFocusOptions`. Absent, it clears as it always has. */
  focus?: ChartFocusOptions
  /**
   * Draw at the height of the box the chart is in, which the caller gives a height of its own,
   * instead of at `height` (which is then only what it is drawn at before the box is measured).
   */
  fillHeight?: boolean
  /** Tag each line's value at the focused year with a chip beside its dot; see `ChartValueTags`. */
  valueTags?: ValueTagSpec | undefined
  /**
   * Where the tooltip stops, as places on the axis in increasing order, fractions allowed: for readings taken on days
   * of their own, which an axis of months or years would pass between. Without it the tooltip stops at each place.
   * With it, `tooltip` and `onActiveIndexChange` are given the stop's index in this list, not a place, and a hover
   * reaches the nearest stop however far it is.
   */
  stops?: readonly number[] | undefined
  /**
   * 'quiet' draws three light solid gridlines at most, for a chart whose exact values are read where it is pointed
   * at: a fine grid of dashes adds nothing to read there and is most of what the eye meets.
   */
  grid?: 'quiet' | undefined
  /**
   * Runs the axis up to the next gridline above the highest line, so every line ends at or under a labelled gridline
   * at the plot's top edge. Without it the axis may stop a little past the data, above its last gridline, which reads
   * as a line running out of the chart.
   */
  topAtGridline?: boolean | undefined
  /**
   * Draws the plot from one side of its box to the other, for a chart that sits on the page and runs to the screen's
   * borders: the amounts stand on their gridlines inside the plot, and every word keeps clear of the borders.
   */
  edgeToEdge?: boolean | undefined
  /** The highest and the lowest reading of one line, ringed and named; see `ChartExtremes`. */
  extremes?: ChartExtremeMarks | undefined
}

/** The readings drawn as dots, one list a series, in the order they are joined. */
function readingsOf(series: ChartSeries[]): ScatterPoint[][] {
  return series
    .filter((s) => s.kind === 'scatter' && (s.dots ?? true))
    .map((s) => [...(s.points ?? [])].sort((a, b) => a.xIndex - b.xIndex))
}

function wrapClass({ fillHeight, edgeToEdge }: LinearChartProps): string {
  return [styles.chartWrap, fillHeight && styles.chartWrapFill, edgeToEdge && styles.chartWrapEdge]
    .filter(Boolean)
    .join(' ')
}

/**
 * The focused year, from hover, touch or keys, and its tooltip: told to the caller as it changes, and the one tooltip
 * open on the page while it shows.
 */
function useFocusedTooltip(
  geo: ChartGeometry,
  svgRef: RefObject<SVGSVGElement | null>,
  containerRef: RefObject<HTMLDivElement | null>,
  { focus, tooltip, tooltipMode = 'full', onActiveIndexChange, stops, solidCard }: LinearChartProps,
) {
  const { xForIndex } = geo
  const cardRef = useRef<HTMLDivElement>(null)
  const xForStop = useCallback((i: number) => xForIndex(stops?.[i] ?? 0), [xForIndex, stops])
  const { active, dismiss, ...handlers } = useChartFocus(
    stops ? stops.length : geo.n,
    stops ? xForStop : xForIndex,
    containerRef,
    // Readings far apart leave most of the plot out of a hover's usual reach: there the nearest is shown, as a drag does.
    stops ? { ...focus, hoverReach: Infinity } : focus,
    svgRef,
    cardRef,
  )
  // Where on the axis the focus is: the stop's place, which the crosshair, the dots and the tags are drawn at.
  const place = active == null ? null : stops ? (stops[active] ?? null) : active
  const focusX = place != null ? geo.xForIndex(place) : 0
  const anchor = useSvgAnchor(
    svgRef,
    place != null ? focusX : null,
    place != null ? cardStandsOn(geo, solidCard) : null,
  )
  const tip = active != null ? tooltip(active) : null
  const showsTooltip = tooltipShows(tip, tooltipMode)

  useEffect(() => {
    onActiveIndexChange?.(active)
  }, [active, onActiveIndexChange])

  // Only one chart's tooltip stays open at a time across the page: claiming the registry
  // closes whoever had it before. Gated on showsTooltip, not `active`, so a chart tracking
  // focus without ever rendering a tooltip (tooltipMode="hidden") can never close a real one.
  useEffect(() => {
    if (showsTooltip) claimActiveTooltip(dismiss)
    else releaseActiveTooltip(dismiss)
    return () => releaseActiveTooltip(dismiss)
  }, [showsTooltip, dismiss])
  return { place, handlers, focusX, anchor, cardRef, tip, showsTooltip }
}

/**
 * Where on the chart a floating card stands: on the plot, or for one that takes presses on the chart's own top edge.
 * Opened under a mouse in the room over the plot, that card would take the mouse off the chart and close again.
 */
function cardStandsOn(
  { padTop }: ChartGeometry,
  solidCard: boolean | undefined,
): number {
  return solidCard ? 0 : padTop
}

/** What a chart asks of its card, with the focus at `place`. */
function cardOf(
  { series, dockBelow, dockPast, dockInside, oneLine, lineKeys, solidCard }: LinearChartProps,
  { scaleY }: ChartGeometry,
  place: number | null,
  x: number,
) {
  const read = series.flatMap((s) => s.points?.filter((p) => p.xIndex === place) ?? [])
  const inside = dockInside ? { x, heights: read.map((p) => scaleY(p.value)) } : undefined
  return { dockBelow, dockPast, dockInside: inside, oneLine, lineKeys, solid: solidCard }
}

export function LinearChart(props: LinearChartProps) {
  const { height, series, formatValue, ariaLabel } = props
  const { tooltipMode = 'full', onActiveIndexChange, fillHeight } = props
  const svgRef = useRef<SVGSVGElement>(null)
  // useId can return characters (colons, in older React) that a url(#...) reference does not take.
  const uid = useId().replace(/:/g, '')
  const plotClipId = `plot-${uid}`
  const keysId = `keys-${uid}`
  const containerRef = useRef<HTMLDivElement>(null)
  // The viewBox is the wrapper's width in CSS pixels, so text, strokes and hit areas
  // render at their own size instead of being scaled up with the chart.
  const { width, height: drawnHeight } = useChartBox(containerRef, height, fillHeight)
  const geo = useRoomyGeometry(svgRef, props, width, drawnHeight)
  const { place, handlers, focusX, tip, showsTooltip, ...floats } = useFocusedTooltip(geo, svgRef, containerRef, props)
  const lineSeries = series.filter((s) => s.kind !== 'area' && s.kind !== 'band' && s.kind !== 'scatter')
  // A chart that takes focus can be stepped through with the keyboard, which nothing on it says.
  const steppable = tabIndexFor(tooltipMode, onActiveIndexChange) === 0

  return (
    <div ref={containerRef} className={wrapClass(props)} data-chart-edge={props.edgeToEdge ? '' : undefined}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${drawnHeight}`}
        className={props.focus?.scrollThrough ? `${styles.svg} ${styles.svgScrolls}` : styles.svg}
        role="img"
        aria-label={ariaLabel}
        {...describedBy(steppable, keysId)}
        tabIndex={tabIndexFor(tooltipMode, onActiveIndexChange)}
        onContextMenu={(e) => e.preventDefault()}
        {...handlers}
      >
        <ChartPlotLayers
          series={series}
          geo={geo}
          formatValue={formatValue}
          plotClipId={plotClipId}
          refCurves={props.refCurves}
          refHighlight={props.refHighlight}
        />
        <ChartLineLayers series={series} lineSeries={lineSeries} geo={geo} />
        <ChartMarkLayers {...props} geo={geo} drawnHeight={drawnHeight} active={place} />
        <ChartExtremes extremes={props.extremes} readings={readingsOf(series)} geo={geo} active={place} />
        {geo.edgeToEdge ? <ChartEdgeValueLabels geo={geo} formatValue={formatValue} /> : null}
        <ChartFocusLayers
          series={series}
          lineSeries={lineSeries}
          valueTags={props.valueTags}
          geo={geo}
          width={width}
          active={place}
          focusX={focusX}
        />
      </svg>
      <StepKeysHint id={keysId} show={steppable} />
      {tip && showsTooltip ? (
        <ChartTooltip {...floats} chart={containerRef} {...tip} {...cardOf(props, geo, place, focusX)} />
      ) : null}
    </div>
  )
}
