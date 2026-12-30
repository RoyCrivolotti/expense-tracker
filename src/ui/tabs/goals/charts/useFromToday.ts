import { useMemo } from 'react'
import type { PlanFromToday } from '#src/engine/index.ts'
import type { ChartSeries } from '#src/ui/charts/LinearChart.tsx'
import { pointSeriesValueAt } from '#src/ui/charts/linearScale.ts'
import { PLAN_COLOR } from '../scenarioInk'
import { yearLabel } from '../yearLabel'
import { fromTodayPoints } from './fromTodayLine'
import type { FromTodayRow } from './heroLegendState'
import { endYear, type HeroAxis } from './heroSeries'
import { inflatePoints } from './nominalTransform'

/**
 * The plan from the latest check-in, hero only: the same assumptions projected from the
 * balance actually there, drawn from the check-in's place on the plan's axis as a dotted
 * line in the plan's colour, so ahead or behind can be read on into the future rather than
 * only as a gap today.
 */
export function useFromTodaySeries(
  isHero: boolean,
  fromToday: PlanFromToday | null | undefined,
  inflationRate: number,
  windowYears: number | null,
  extentYears: number,
  planOffset: number,
): ChartSeries | null {
  return useMemo(() => {
    if (!isHero || !fromToday) return null
    const limit = windowYears ?? extentYears
    const all = fromTodayPoints(fromToday, inflationRate, planOffset)
    const points = all.filter((p) => p.xIndex <= limit)
    // The steps sit a fraction of a year past the axis' own (the check-in is not on a year), so
    // the last one inside the window stops short of it, and the line has no value at the final
    // year. Carry it there along the step it is cut from.
    const last = points[points.length - 1]
    const next = all[points.length]
    if (last && next && last.xIndex < limit) {
      const t = (limit - last.xIndex) / (next.xIndex - last.xIndex)
      points.push({ xIndex: limit, value: Math.round(last.value + t * (next.value - last.value)) })
    }
    if (points.length < 2) return null
    return {
      id: 'from-today',
      color: PLAN_COLOR,
      values: [],
      kind: 'scatter',
      points,
      connect: true,
      dashed: true,
      dots: false,
      tagged: true,
    }
  }, [isHero, fromToday, inflationRate, windowYears, extentYears, planOffset])
}

/**
 * The from-today line's last figure, past the window or not, in the view's money, and the year it is for. It ends part
 * of the way through a year of the axis, since it starts at the check-in. Where the axis has a place for the year it ends
 * in, the figure is the one at that place, which is what the chips, the card and the list say when they read that year:
 * the figure of its last day would be a second amount under the same year.
 */
function fromTodayEnd(
  fromToday: PlanFromToday,
  projectionRate: number,
  nominalMode: boolean,
  planOffset: number,
  axis: HeroAxis,
): FromTodayRow['end'] {
  const real = {
    id: 'from-today',
    color: '',
    values: [],
    points: fromTodayPoints(fromToday, projectionRate, planOffset),
  }
  const points = (nominalMode ? inflatePoints([real], projectionRate)[0]?.points : undefined) ?? real.points
  const last = points.at(-1) ?? { xIndex: 0, value: 0 }
  // A sum a hair under a whole year is that year.
  const place = Math.floor(last.xIndex + 1e-9)
  const origin = axis.calendar ? axis.origin : null
  const placeName = yearLabel(place, origin)
  const year = origin ? endYear(fromToday.since, origin, fromToday.scenario.horizonYears) : placeName
  const atPlace = year === placeName ? pointSeriesValueAt(points, place) : null
  return { valueCents: atPlace ?? last.value, year, calendar: origin !== null }
}

/** The from-today line as its rows read it: `line` is it as drawn, null while it is hidden. Null where the window has none of it. */
export function useFromTodayRow(
  inWindow: boolean,
  line: ChartSeries | null,
  fromToday: PlanFromToday | null | undefined,
  projectionRate: number,
  nominalMode: boolean,
  planOffset: number,
  axis: HeroAxis,
): FromTodayRow | null {
  return useMemo(() => {
    if (!fromToday || !inWindow) return null
    return {
      label: `${fromToday.scenario.name}, from today`,
      color: PLAN_COLOR,
      line,
      end: fromTodayEnd(fromToday, projectionRate, nominalMode, planOffset, axis),
    }
  }, [inWindow, line, fromToday, projectionRate, nominalMode, planOffset, axis])
}
