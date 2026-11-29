import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { drawnValuesOf } from '#src/ui/charts/steppedPoints.ts'

function factor(
  yearOffset: number,
  inflationRate: number,
): number {
  return Math.pow(1 + inflationRate, yearOffset)
}

/**
 * The plan in the money of each future year. The projection is real, in the plan's euros,
 * so the nominal view multiplies every drawn value and band edge up by the rate over its
 * year. Scatter points are left alone: check-ins are already nominal.
 */
export function inflateSeries(
  series: ChartSeries[],
  years: number[],
  inflationRate: number,
): ChartSeries[] {
  return series.map((s) => {
    // A series placed between the axis' places is inflated by the year each value sits at.
    const inflate = (values: number[]) =>
      values.map((v, i) => Math.round(v * factor(s.xs?.[i] ?? years[i] ?? i, inflationRate)))
    return {
      ...s,
      values: inflate(s.values),
      ...(s.preStep ? { preStep: inflate(s.preStep) } : {}),
      ...(s.band
        ? {
            band: {
              lo: inflate(s.band.lo),
              hi: inflate(s.band.hi),
              ...(s.band.loPre ? { loPre: inflate(s.band.loPre) } : {}),
              ...(s.band.hiPre ? { hiPre: inflate(s.band.hiPre) } : {}),
            },
          }
        : {}),
    }
  })
}

/**
 * Check-in points brought to the plan's euros, each by its own fractional `xIndex`, so an
 * actual exactly on plan sits on the real line rather than reading as ahead of it.
 */
export function deflatePoints(
  series: ChartSeries[],
  inflationRate: number,
): ChartSeries[] {
  return series.map((s) =>
    s.points
      ? { ...s, points: s.points.map((p) => ({ ...p, value: Math.round(p.value / factor(p.xIndex, inflationRate)) })) }
      : s,
  )
}

/** A projection given as points is real like the lines: the nominal view inflates each by its own year. */
export function inflatePoints(
  series: ChartSeries[],
  inflationRate: number,
): ChartSeries[] {
  return series.map((s) =>
    s.points
      ? { ...s, points: s.points.map((p) => ({ ...p, value: Math.round(p.value * factor(p.xIndex, inflationRate)) })) }
      : s,
  )
}

/** Real point series as drawn: inflated with the lines in the nominal view, untouched otherwise. */
function drawnRealPoints(
  realPoints: ChartSeries[],
  nominalMode: boolean,
  rate: number,
): ChartSeries[] {
  return nominalMode ? inflatePoints(realPoints, rate) : realPoints
}

/**
 * The plan's lines in the nominal view: `drawn` at the rate being looked at, and `floor`, the
 * lines at the saved rate, which the axis is held to. They are the same lines unless a previewed
 * rate came with a projection of its own (`floorSeries` is the saved rate's).
 */
function nominalLines(
  series: ChartSeries[],
  floorSeries: ChartSeries[] | null,
  years: number[],
  savedRate: number,
  drawnRate: number,
): { floor: ChartSeries[]; drawn: ChartSeries[] } {
  const floor = inflateSeries(floorSeries ?? series, years, savedRate)
  const drawn = floorSeries === null && drawnRate === savedRate ? floor : inflateSeries(series, years, drawnRate)
  return { floor, drawn }
}

/**
 * The plan is real, so the default view is the plan's euros with the check-in dots deflated
 * to it; the nominal view inflates the plan instead and leaves the dots as they are.
 *
 * `inflationRate` is the owner's assumed inflation: it inflates the plan and its band in the
 * nominal view and deflates the dots in the other, the same rate every other comparison with
 * actuals uses, so the chart cannot disagree with the status beside it.
 *
 * `viewInflation` is a preview of the nominal view under another rate. It changes what is
 * drawn there and nothing else. `series` must already be projected at that rate, since the
 * monthly amount is euros as sent and the real line depends on the inflation it is brought
 * back by: inflating a line projected at the saved rate would not be the plan at the other
 * rate. The axis floor is the height the saved rate gives that view (`floorSeries`, the lines
 * projected at the saved rate), so stepping the preview moves the plan against a scale that
 * holds still. The chart itself grows the axis when a drawn line no longer fits, which it does
 * rather than clip.
 *
 * Each view fits its own axis: Purchasing power has no floor, so it is not stretched to make
 * room for the nominal plan, which runs far higher over thirty years. The band does not set
 * the axis in either view, so it is left out of the floor.
 */
export function computeChartDisplayData(
  series: ChartSeries[],
  extraSeries: ChartSeries[],
  years: number[],
  nominalMode: boolean,
  inflationRate: number,
  band: ChartSeries | null = null,
  viewInflation: number | null = null,
  /** Real projections drawn as points (the plan from today): inflated with the lines, never deflated. */
  realPoints: ChartSeries[] = [],
  /** The lines projected at the saved rate, when `series` is projected at a previewed one: what the axis floor is read from. */
  floorSeries: ChartSeries[] | null = null,
): {
  displaySeries: ChartSeries[]
  displayExtraSeries: ChartSeries[]
  displayRealPoints: ChartSeries[]
  displayBand: ChartSeries | null
  /** Floor for the chart's axis: the saved rate's Nominal height, and none in Purchasing power. */
  yDomainMax: number | undefined
  /** The highest value drawn in this view, band aside; what the reference lines are held to. */
  drawnMax: number | undefined
} {
  const drawnRate = viewInflation ?? inflationRate
  const { floor: nominalSeries, drawn: drawnSeries } = nominalLines(
    series,
    floorSeries,
    years,
    inflationRate,
    drawnRate,
  )
  const displaySeries = nominalMode ? drawnSeries : series
  const displayExtraSeries = nominalMode ? extraSeries : deflatePoints(extraSeries, inflationRate)
  const displayRealPoints = drawnRealPoints(realPoints, nominalMode, drawnRate)
  // The band is the line's own spread, so it goes up with the line or it bounds nothing.
  const displayBand = band && nominalMode ? (inflateSeries([band], years, drawnRate)[0] ?? null) : band
  return {
    displaySeries,
    displayExtraSeries,
    displayRealPoints,
    displayBand,
    yDomainMax: nominalMode ? maxOf(nominalSeries.flatMap(drawnValuesOf)) : undefined,
    drawnMax: maxOf([
      ...displaySeries.flatMap(drawnValuesOf),
      ...[...displayExtraSeries, ...displayRealPoints].flatMap((s) => s.points?.map((p) => p.value) ?? []),
    ]),
  }
}

function maxOf(values: number[]): number | undefined {
  return values.length > 0 ? Math.max(...values) : undefined
}
