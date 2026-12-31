import type { ListSight } from './useListReadable'
import type { MoneyFormat } from '#src/engine/index.ts'
import { RETURN_BAND_SPREAD } from '#src/engine/index.ts'
import { formatMoneyShort } from '../chartTheme'
import type { HintText } from './ChartHint'
import type { ChartKeyMarks } from './ChartKeys'
import { insideWindow } from './heroWindow'

/** The breakdown floats on the half of the chart the pointer is not in. */
export function floatSideFor(
  activeIndex: number | null,
  pointCount: number,
): 'start' | 'end' {
  return activeIndex != null && activeIndex > (pointCount - 1) / 2 ? 'start' : 'end'
}

/** The page scrolls from the chart, and a slide along it, a hold or a tap reads it. */
const READ_BY_TOUCH = { scrollThrough: true } as const

/** Pixels: tall enough on a desktop to read thirty years, short enough on a phone to fit above the fold. */
function heroHeight(narrow: boolean): number {
  // A wide screen gives the chart the page's width, and a plot that wide needs the height to
  // stay a chart and not a ribbon. The open scenario's chip is as tall as its tags make it, the
  // title is two lines (what the chart is, then what the plan comes to), and the levers bar held
  // at the bottom of a 1280x800 screen still has to clear the legend under the chart.
  return narrow ? 210 : 304
}

const PROJECTION_LABEL = 'Invested portfolio projection by year'

/** The chart's accessible name, which carries the FI target when it is only marked: the marker's own title is not read out of an image. */
export function projectionLabel(marker: { title: string } | undefined): string {
  return marker ? `${PROJECTION_LABEL}. ${marker.title}` : PROJECTION_LABEL
}

/** The FI target as a marker on the chart's top edge when it is above the chart, so leaving it off the axis is not a silent omission. */
export function fiMarker(
  cents: number | null,
  format: MoneyFormat,
): { label: string; title: string } | undefined {
  if (cents === null) return undefined
  const amount = formatMoneyShort(cents, format)
  return { label: `FI ${amount}`, title: `The FI target, ${amount}, is above the top of this chart.` }
}

/**
 * The line above the chart. On a wide screen the hero has none: what it said is a note under the
 * legend instead (HeroNote), so the chart starts two lines higher and the page does not move
 * when a year is hovered.
 */
export function chartHint(
  isHero: boolean,
  narrow: boolean,
  phone: boolean,
  money: string,
  expectedRealReturn: number,
): HintText | null {
  // What the chart's euros are leads, apart from the rest, so it can stay in view when the rest is folded.
  const said = (rest: string) => ({ lead: `${money.charAt(0).toUpperCase()}${money.slice(1)}.`, rest })
  if (!isHero) return said(DEFAULT_HINT)
  return narrow ? said(heroHint(expectedRealReturn, phone)) : null
}

/** How far the band reaches either side of the return: three points, or less down below a return of three, where it stops at zero. */
export function bandReach(expectedRealReturn: number): { either: string; lowerAndHigher: string } {
  return expectedRealReturn >= RETURN_BAND_SPREAD
    ? { either: 'three points either side', lowerAndHigher: 'three points lower and higher' }
    : { either: 'up to three points either side', lowerAndHigher: 'up to three points lower and three points higher' }
}

/** The today marker, only while it lies inside the window. */
export function todayProp(
  todayIndex: number | undefined,
  windowYears: number | null,
): { todayIndex?: number } {
  return insideWindow(todayIndex, windowYears) && todayIndex !== undefined ? { todayIndex } : {}
}

export function variantProps(
  isHero: boolean,
  narrow: boolean,
  markerYears: { yearIndex: number }[],
  lifeEventMarkers: { yearIndex: number; label: string; amountCents: number }[],
  onActiveIndexChange: (index: number | null) => void,
  listSight: ListSight = 'none',
) {
  return isHero
    ? {
        height: heroHeight(narrow),
        markerYears,
        lifeEventMarkers,
        // On a wide screen the chips above the chart read every line at the year pointed at, so it has no card. On a
        // phone it always has one. In between, where the list is under a narrow chart, the card is for while that cannot
        // be read whole (`useListReadable`): with the list on screen it would only cover it. It keeps above the chart,
        // since below is where the hand is, and while any of the list is in sight it is never drawn below, over it: the
        // rows in sight are then the reading. A phone's row gives no figures, so there it goes below, under the row.
        tooltipMode: narrow && listSight !== 'whole' ? ('full' as const) : ('hidden' as const),
        dockBelow: listSight === 'part' ? ('never' as const) : false,
        // One row a line, so six lines take a fifth of a phone's screen, not half of it.
        oneLine: true,
        onActiveIndexChange,
        // Its values are read where it is pointed at, so a few light lines are enough to place them.
        grid: 'quiet' as const,
        // Every line ends at or under its top labelled gridline: a line above the last one reads as leaving the chart.
        topAtGridline: true,
        // A phone draws it on the page, from border to border; a wide screen in its card.
        edgeToEdge: narrow,
        focus: READ_BY_TOUCH,
      }
    : { height: 210, markerYears: [], tooltipMode: 'full' as const }
}

const YEAR_VALUES = 'Select a year on the chart for values and the purchase breakdown.'
const PHONE_YEAR_VALUES =
  'Press a year on the chart for its values, then the row under the chart for every line in full and the purchase breakdown.'

function heroHint(
  expectedRealReturn: number,
  phone: boolean,
): string {
  return `At a purchase year, return and contributions apply before the down payment is withdrawn. ${phone ? PHONE_YEAR_VALUES : YEAR_VALUES} Dashed vertical marks show purchase years. The shaded band is the edited plan at a return ${bandReach(expectedRealReturn).lowerAndHigher}: how much the return matters, not how likely an outcome is.`
}
const DEFAULT_HINT =
  'Compare saved scenarios plus your live edits. At a purchase year, return and contributions apply before the down payment is withdrawn. Hover that year for the breakdown.'

/** Which marks the hero chart draws beyond its lines, for the key under the legend. */
export function chartKeyMarks(
  isHero: boolean,
  checkinSeries: number,
  lifeEvents: { amountCents: number }[],
): ChartKeyMarks {
  return {
    checkins: isHero && checkinSeries > 0,
    lifeIn: lifeEvents.some((ev) => ev.amountCents >= 0),
    lifeOut: lifeEvents.some((ev) => ev.amountCents < 0),
  }
}
